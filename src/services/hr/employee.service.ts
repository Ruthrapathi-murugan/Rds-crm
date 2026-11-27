import "server-only";
import { Types, type ClientSession } from "mongoose";
import {
  EMPLOYEE_DOCUMENT_TYPE_LABELS,
  EMPLOYMENT_STATUS_LABELS,
  WORKING_EMPLOYMENT_STATUSES,
  type EmployeeDocumentType,
  type EmploymentStatus,
  type EmploymentType,
} from "@/lib/constants";
import { BadRequestError, ConflictError, ForbiddenError, isDuplicateKeyError, NotFoundError } from "@/lib/errors";
import { dayKeyOf } from "@/lib/hr/calendar";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { hasPermission } from "@/lib/permissions";
import { parseDateInputIST } from "@/lib/utils/date";
import { formatINR, sumPaise } from "@/lib/utils/money";
import type { EmployeeFormData } from "@/lib/validations/employee";
import { EmployeeModel, type EmployeeDoc } from "@/models/employee";
import { SalaryStructureModel, type SalaryStructureDoc } from "@/models/salary-structure";
import { UserModel } from "@/models/user";
import type { ListParams, Option, Paginated, SessionUser } from "@/types";
import { logActivity } from "../activity.service";
import { attachFiles, fileInfos, type StoredFileInfo } from "../file.service";
import { isoOrNull, userNames } from "../lookup.service";
import { nextSimpleNumber } from "../numbering.service";
import { andFilters, toObjectId } from "../scope";

export const EMPLOYEE_SORTS = ["fullName", "employeeCode", "joiningDate", "department", "createdAt"] as const;
export type EmployeeSort = (typeof EMPLOYEE_SORTS)[number];

export type EmployeeFilters = {
  status?: EmploymentStatus;
  department?: string;
  /** Defaults to active employees only. */
  list?: "active" | "inactive" | "all";
};

export type EmployeeRow = {
  id: string;
  employeeCode: string;
  fullName: string;
  mobile: string;
  email: string;
  designation: string;
  department: string;
  employmentType: EmploymentType;
  status: EmploymentStatus;
  isActive: boolean;
  joiningDate: string;
  photoId: string | null;
  linkedUser: boolean;
};

export type SalaryComponentDto = { name: string; amountPaise: number };

export type SalaryStructureDto = {
  id: string;
  effectiveFrom: string;
  basicPaise: number;
  allowances: SalaryComponentDto[];
  deductions: SalaryComponentDto[];
  grossPaise: number;
  netFixedPaise: number;
  notes: string;
  createdByName: string | null;
  createdAt: string;
};

export type EmployeeDocumentDto = {
  id: string;
  type: EmployeeDocumentType;
  typeLabel: string;
  name: string;
  file: StoredFileInfo | null;
  uploadedAt: string;
  uploadedByName: string | null;
};

export type EmployeeDetail = EmployeeRow & {
  address: string;
  city: string;
  state: string;
  pincode: string;
  dateOfBirth: string | null;
  pan: string;
  exitDate: string | null;
  photo: StoredFileInfo | null;
  userId: string | null;
  userName: string | null;
  bankDetails: { accountHolderName: string; bankName: string; accountNumber: string; ifsc: string; branch: string; upiId: string };
  emergencyContact: { name: string; relationship: string; phone: string };
  documents: EmployeeDocumentDto[];
  notes: string;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  /** Only when the viewer may see salaries (payroll:read) — otherwise null. */
  salary: { current: SalaryStructureDto | null; history: SalaryStructureDto[] } | null;
};

function toRow(d: EmployeeDoc): EmployeeRow {
  return {
    id: d._id.toString(),
    employeeCode: d.employeeCode,
    fullName: d.fullName,
    mobile: d.mobile,
    email: d.email ?? "",
    designation: d.designation,
    department: d.department,
    employmentType: d.employmentType as EmploymentType,
    status: d.status as EmploymentStatus,
    isActive: Boolean(d.isActive),
    joiningDate: d.joiningDate.toISOString(),
    photoId: d.photo?.toString() ?? null,
    linkedUser: Boolean(d.user),
  };
}

function toSalaryDto(s: SalaryStructureDoc, names: Map<string, string>): SalaryStructureDto {
  const allowances = (s.allowances ?? []).map((a) => ({ name: a.name, amountPaise: a.amountPaise }));
  const deductions = (s.deductions ?? []).map((a) => ({ name: a.name, amountPaise: a.amountPaise }));
  const gross = s.basicPaise + sumPaise(allowances.map((a) => a.amountPaise));
  return {
    id: s._id.toString(),
    effectiveFrom: s.effectiveFrom.toISOString(),
    basicPaise: s.basicPaise,
    allowances,
    deductions,
    grossPaise: gross,
    netFixedPaise: gross - sumPaise(deductions.map((d) => d.amountPaise)),
    notes: s.notes ?? "",
    createdByName: names.get(s.createdBy.toString()) ?? null,
    createdAt: s.createdAt.toISOString(),
  };
}

function searchClause(q: string) {
  if (!q) return {};
  const re = new RegExp(escapeRegex(q), "i");
  return { $or: [{ fullName: re }, { employeeCode: re }, { mobile: re }, { email: re }, { designation: re }, { department: re }] };
}

export async function listEmployees(
  user: SessionUser,
  params: ListParams<EmployeeSort>,
  filters: EmployeeFilters = {},
): Promise<Paginated<EmployeeRow>> {
  if (!hasPermission(user, "hr:read")) throw new ForbiddenError();
  await connectToDatabase();
  const base: Record<string, unknown> = {};
  const list = filters.list ?? "active";
  if (list !== "all") base.isActive = list === "active";
  if (filters.status) base.status = filters.status;
  if (filters.department) base.department = filters.department;
  const filter = andFilters(base, searchClause(params.q));
  const sort: Record<string, 1 | -1> = { [params.sort]: params.dir === "asc" ? 1 : -1, _id: -1 };
  const [docs, total] = await Promise.all([
    EmployeeModel.find(filter).sort(sort).skip(skipFor(params)).limit(params.pageSize).lean(),
    EmployeeModel.countDocuments(filter),
  ]);
  return paginated((docs as EmployeeDoc[]).map(toRow), total, params);
}

export async function employeeDepartments(): Promise<string[]> {
  await connectToDatabase();
  const values = (await EmployeeModel.distinct("department")) as string[];
  return values.filter(Boolean).sort((a, b) => a.localeCompare(b));
}

export async function employeeCounts() {
  await connectToDatabase();
  const [active, inactive, unlinked] = await Promise.all([
    EmployeeModel.countDocuments({ isActive: true }),
    EmployeeModel.countDocuments({ isActive: false }),
    EmployeeModel.countDocuments({ isActive: true, user: null }),
  ]);
  return { active, inactive, unlinked };
}

/** Salary structure in force on `asOf` (the latest version effective on or before it). */
export async function currentSalaryStructure(employeeId: string | Types.ObjectId, asOf = new Date(), session?: ClientSession) {
  return SalaryStructureModel.findOne({ employee: employeeId, effectiveFrom: { $lte: asOf } })
    .sort({ effectiveFrom: -1 })
    .session(session ?? null)
    .lean();
}

export async function getEmployee(user: SessionUser, id: string): Promise<EmployeeDetail | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await EmployeeModel.findById(id).lean()) as EmployeeDoc | null;
  if (!doc) return null;

  const canSeeSalary = hasPermission(user, "payroll:read");
  const structures = canSeeSalary ? await SalaryStructureModel.find({ employee: doc._id }).sort({ effectiveFrom: -1 }).lean() : [];
  const [names, files] = await Promise.all([
    userNames([doc.user, doc.createdBy, ...doc.documents.map((d) => d.uploadedBy), ...structures.map((s) => s.createdBy)]),
    fileInfos([doc.photo, ...doc.documents.map((d) => d.file)]),
  ]);
  const fileById = new Map(files.map((f) => [f.id, f]));
  const history = structures.map((s) => toSalaryDto(s as SalaryStructureDoc, names));
  const now = Date.now();
  const current = history.find((s) => new Date(s.effectiveFrom).getTime() <= now) ?? null;

  return {
    ...toRow(doc),
    address: doc.address ?? "",
    city: doc.city ?? "",
    state: doc.state ?? "",
    pincode: doc.pincode ?? "",
    dateOfBirth: isoOrNull(doc.dateOfBirth),
    pan: doc.pan ?? "",
    exitDate: isoOrNull(doc.exitDate),
    photo: doc.photo ? (fileById.get(doc.photo.toString()) ?? null) : null,
    userId: doc.user?.toString() ?? null,
    userName: doc.user ? (names.get(doc.user.toString()) ?? null) : null,
    bankDetails: {
      accountHolderName: doc.bankDetails?.accountHolderName ?? "",
      bankName: doc.bankDetails?.bankName ?? "",
      accountNumber: doc.bankDetails?.accountNumber ?? "",
      ifsc: doc.bankDetails?.ifsc ?? "",
      branch: doc.bankDetails?.branch ?? "",
      upiId: doc.bankDetails?.upiId ?? "",
    },
    emergencyContact: {
      name: doc.emergencyContact?.name ?? "",
      relationship: doc.emergencyContact?.relationship ?? "",
      phone: doc.emergencyContact?.phone ?? "",
    },
    documents: [...doc.documents]
      .sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime())
      .map((d) => ({
        id: (d as { _id: Types.ObjectId })._id.toString(),
        type: d.type as EmployeeDocumentType,
        typeLabel: EMPLOYEE_DOCUMENT_TYPE_LABELS[d.type as EmployeeDocumentType],
        name: d.name,
        file: fileById.get(d.file.toString()) ?? null,
        uploadedAt: d.uploadedAt.toISOString(),
        uploadedByName: names.get(d.uploadedBy.toString()) ?? null,
      })),
    notes: doc.notes ?? "",
    createdByName: names.get(doc.createdBy.toString()) ?? null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    salary: canSeeSalary ? { current, history } : null,
  };
}

function employeeFields(data: EmployeeFormData) {
  return {
    fullName: data.fullName,
    mobile: data.mobile,
    email: data.email,
    address: data.address,
    city: data.city,
    state: data.state,
    pincode: data.pincode,
    dateOfBirth: data.dateOfBirth ?? undefined,
    pan: data.pan,
    designation: data.designation,
    department: data.department,
    employmentType: data.employmentType,
    joiningDate: data.joiningDate,
    status: data.status,
    user: data.user ?? undefined,
    bankDetails: data.bankDetails,
    emergencyContact: data.emergencyContact,
    notes: data.notes,
  };
}

async function assertLinkableUser(userId: string | null, employeeId: Types.ObjectId | null, session: ClientSession) {
  if (!userId) return;
  const exists = await UserModel.exists({ _id: userId, isActive: true }).session(session);
  if (!exists) throw new BadRequestError("Choose an active CRM login.", { user: ["Choose an active CRM login"] });
  const taken = await EmployeeModel.findOne({ user: userId, ...(employeeId ? { _id: { $ne: employeeId } } : {}) })
    .select("fullName")
    .session(session)
    .lean();
  if (taken) throw new ConflictError(`That login is already linked to ${taken.fullName}.`);
}

type SalaryData = NonNullable<EmployeeFormData["salary"]>;

const sameComponents = (a: readonly { name: string; amountPaise: number }[], b: readonly { name: string; amountPaise: number }[]) =>
  a.length === b.length && a.every((x, i) => x.name === b[i].name && x.amountPaise === b[i].amountPaise);

/**
 * Saves a salary version when the figures differ from the one in force on
 * the effective date. A version on the same date is replaced (fixing a typo
 * does not create history noise).
 */
async function saveSalaryIfChanged(
  session: ClientSession,
  user: SessionUser,
  employeeId: Types.ObjectId,
  salary: SalaryData,
  effectiveFrom: Date,
): Promise<{ changed: boolean; grossPaise: number }> {
  const allowances = salary.allowances.map((a) => ({ name: a.name, amountPaise: a.amount }));
  const deductions = salary.deductions.map((a) => ({ name: a.name, amountPaise: a.amount }));
  const grossPaise = salary.basic + sumPaise(allowances.map((a) => a.amountPaise));
  const existing = await currentSalaryStructure(employeeId, effectiveFrom, session);
  if (
    existing &&
    existing.basicPaise === salary.basic &&
    sameComponents(existing.allowances ?? [], allowances) &&
    sameComponents(existing.deductions ?? [], deductions)
  ) {
    return { changed: false, grossPaise };
  }
  if (!existing && salary.basic === 0 && allowances.length === 0 && deductions.length === 0) return { changed: false, grossPaise };
  await SalaryStructureModel.updateOne(
    { employee: employeeId, effectiveFrom },
    { $set: { basicPaise: salary.basic, allowances, deductions, createdBy: new Types.ObjectId(user.id) } },
    { upsert: true, session },
  );
  return { changed: true, grossPaise };
}

function requireHrWrite(user: SessionUser) {
  if (!hasPermission(user, "hr:write")) throw new ForbiddenError();
}

export async function createEmployee(user: SessionUser, data: EmployeeFormData) {
  requireHrWrite(user);
  await connectToDatabase();
  try {
    const result = await withTransaction(async (session) => {
      await assertLinkableUser(data.user, null, session);
      const id = new Types.ObjectId();
      const photo = data.photo ? (await attachFiles(session, user, [data.photo], "employee_photo", id, "photo"))[0] : undefined;
      const [employee] = await EmployeeModel.create(
        [
          {
            _id: id,
            ...employeeFields(data),
            photo,
            employeeCode: await nextSimpleNumber("employee", session),
            isActive: true,
            createdBy: user.id,
          },
        ],
        { session },
      );
      let salaryNote = "";
      if (data.salary && hasPermission(user, "payroll:manage")) {
        const saved = await saveSalaryIfChanged(session, user, id, data.salary, data.salary.effectiveFrom ?? data.joiningDate);
        if (saved.changed) salaryNote = ` with a monthly gross salary of ${formatINR(saved.grossPaise)}`;
      }
      await logActivity(
        {
          actor: user,
          action: "employee.created",
          entityType: "employee",
          entityId: employee._id,
          entityLabel: employee.fullName,
          message: `Added employee ${employee.employeeCode} — ${employee.fullName}${salaryNote}`,
          sensitive: Boolean(salaryNote),
        },
        session,
      );
      return { id: employee._id.toString(), employeeCode: employee.employeeCode };
    });
    return result;
  } catch (error) {
    if (isDuplicateKeyError(error) && Object.keys(error.keyPattern ?? {}).includes("user")) {
      throw new ConflictError("That login is already linked to another employee.");
    }
    throw error;
  }
}

export async function updateEmployee(user: SessionUser, id: string, data: EmployeeFormData) {
  requireHrWrite(user);
  await connectToDatabase();
  const employeeId = toObjectId(id, "Employee");
  try {
    return await withTransaction(async (session) => {
      const employee = await EmployeeModel.findById(employeeId).session(session);
      if (!employee) throw new NotFoundError("Employee");
      await assertLinkableUser(data.user, employee._id, session);
      const photo = data.photo ? (await attachFiles(session, user, [data.photo], "employee_photo", employee._id, "photo"))[0] : undefined;
      // A deactivated employee keeps their exit status; reactivate them through the status action.
      const fields = employeeFields(data);
      employee.set({ ...fields, status: employee.isActive ? fields.status : employee.status, photo });
      await employee.save({ session });

      let salaryMessage = "";
      if (data.salary && hasPermission(user, "payroll:manage")) {
        const effectiveFrom = data.salary.effectiveFrom ?? parseDateInputIST(dayKeyOf(new Date()));
        const saved = await saveSalaryIfChanged(session, user, employee._id, data.salary, effectiveFrom);
        if (saved.changed) salaryMessage = `Revised salary to ${formatINR(saved.grossPaise)} gross a month from ${dayKeyOf(effectiveFrom)}`;
      }
      await logActivity(
        {
          actor: user,
          action: "employee.updated",
          entityType: "employee",
          entityId: employee._id,
          entityLabel: employee.fullName,
          message: "Updated employee details",
        },
        session,
      );
      if (salaryMessage) {
        await logActivity(
          {
            actor: user,
            action: "employee.salary_revised",
            entityType: "employee",
            entityId: employee._id,
            entityLabel: employee.fullName,
            message: salaryMessage,
            sensitive: true,
          },
          session,
        );
      }
      return { id: employee._id.toString() };
    });
  } catch (error) {
    if (isDuplicateKeyError(error) && Object.keys(error.keyPattern ?? {}).includes("user")) {
      throw new ConflictError("That login is already linked to another employee.");
    }
    throw error;
  }
}

export async function setEmployeeActive(
  user: SessionUser,
  id: string,
  input: { action: "deactivate"; status: "resigned" | "terminated"; exitDate: Date; reason: string } | { action: "reactivate" },
) {
  requireHrWrite(user);
  await connectToDatabase();
  const employee = await EmployeeModel.findById(toObjectId(id, "Employee"));
  if (!employee) throw new NotFoundError("Employee");
  if (input.action === "deactivate") {
    if (!employee.isActive) throw new ConflictError("This employee is already deactivated.");
    if (input.exitDate.getTime() < employee.joiningDate.getTime()) {
      throw new BadRequestError("The exit date cannot be before the joining date.", { exitDate: ["Must be on or after the joining date"] });
    }
    employee.isActive = false;
    employee.status = input.status;
    employee.exitDate = input.exitDate;
    await employee.save();
    await logActivity({
      actor: user,
      action: "employee.deactivated",
      entityType: "employee",
      entityId: employee._id,
      entityLabel: employee.fullName,
      message: `Marked ${EMPLOYMENT_STATUS_LABELS[input.status].toLowerCase()} from ${dayKeyOf(input.exitDate)}: ${input.reason}`,
      sensitive: true,
    });
  } else {
    if (employee.isActive) throw new ConflictError("This employee is already active.");
    employee.isActive = true;
    employee.status = "active";
    employee.exitDate = undefined;
    await employee.save();
    await logActivity({
      actor: user,
      action: "employee.reactivated",
      entityType: "employee",
      entityId: employee._id,
      entityLabel: employee.fullName,
      message: "Reactivated employee",
      sensitive: true,
    });
  }
  return { id: employee._id.toString(), isActive: employee.isActive };
}

export async function addEmployeeDocument(user: SessionUser, id: string, input: { type: EmployeeDocumentType; name: string; file: string }) {
  requireHrWrite(user);
  await connectToDatabase();
  const employeeId = toObjectId(id, "Employee");
  return withTransaction(async (session) => {
    const employee = await EmployeeModel.findById(employeeId).session(session);
    if (!employee) throw new NotFoundError("Employee");
    if (employee.documents.length >= 50) throw new ConflictError("An employee can have at most 50 documents.");
    const [file] = await attachFiles(session, user, [input.file], "employee_document", employee._id, "file");
    employee.documents.push({ type: input.type, name: input.name, file, uploadedBy: new Types.ObjectId(user.id), uploadedAt: new Date() });
    await employee.save({ session });
    await logActivity(
      {
        actor: user,
        action: "employee.document_added",
        entityType: "employee",
        entityId: employee._id,
        entityLabel: employee.fullName,
        message: `Uploaded ${EMPLOYEE_DOCUMENT_TYPE_LABELS[input.type]}: ${input.name}`,
      },
      session,
    );
    return { ok: true };
  });
}

export async function removeEmployeeDocument(user: SessionUser, id: string, documentId: string) {
  requireHrWrite(user);
  await connectToDatabase();
  const employee = await EmployeeModel.findById(toObjectId(id, "Employee"));
  if (!employee) throw new NotFoundError("Employee");
  const doc = employee.documents.find((d) => (d as { _id: Types.ObjectId })._id.toString() === documentId);
  if (!doc) throw new NotFoundError("Document");
  employee.documents.pull({ _id: documentId });
  await employee.save();
  await logActivity({
    actor: user,
    action: "employee.document_removed",
    entityType: "employee",
    entityId: employee._id,
    entityLabel: employee.fullName,
    message: `Removed document: ${doc.name}`,
    sensitive: true,
  });
  return { ok: true };
}

/** Active employees for pickers (payroll, advances, leave on behalf, attendance). */
export async function employeeOptions(q: string, includeInactive = false): Promise<Option[]> {
  await connectToDatabase();
  const docs = await EmployeeModel.find(andFilters(includeInactive ? {} : { isActive: true }, searchClause(q.trim().slice(0, 60))))
    .select("employeeCode fullName designation department")
    .sort({ fullName: 1 })
    .limit(q ? 20 : 200)
    .lean();
  return docs.map((d) => ({
    value: d._id.toString(),
    label: d.fullName,
    description: [d.employeeCode, d.designation, d.department].filter(Boolean).join(" · "),
  }));
}

/** Employees on the books on an IST day (joined on or before it, not left before it). */
export async function employeesOnDay(dayStart: Date) {
  await connectToDatabase();
  return EmployeeModel.find({
    joiningDate: { $lte: dayStart },
    $or: [{ exitDate: null }, { exitDate: { $gte: dayStart } }],
    status: { $in: [...WORKING_EMPLOYMENT_STATUSES, "resigned", "terminated"] },
  })
    .select("employeeCode fullName designation department joiningDate exitDate isActive")
    .sort({ fullName: 1 })
    .lean();
}
