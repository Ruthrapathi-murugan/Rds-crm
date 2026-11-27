import "server-only";
import { Types } from "mongoose";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { connectToDatabase } from "@/lib/mongodb";
import { hasPermission, type Permission } from "@/lib/permissions";
import { EmployeeModel } from "@/models/employee";
import type { SessionUser } from "@/types";

/**
 * Self-service access. Any signed-in user whose login is linked to an
 * employee record can see and act on their OWN attendance, leave, payslips
 * and advances. Seeing anyone else's requires the module permission.
 */

export type OwnEmployee = {
  id: string;
  employeeCode: string;
  fullName: string;
  designation: string;
  department: string;
  joiningDate: string;
  exitDate: string | null;
  isActive: boolean;
};

export async function getOwnEmployee(user: SessionUser): Promise<OwnEmployee | null> {
  await connectToDatabase();
  const doc = await EmployeeModel.findOne({ user: new Types.ObjectId(user.id) })
    .select("employeeCode fullName designation department joiningDate exitDate isActive")
    .lean();
  if (!doc) return null;
  return {
    id: doc._id.toString(),
    employeeCode: doc.employeeCode,
    fullName: doc.fullName,
    designation: doc.designation,
    department: doc.department,
    joiningDate: doc.joiningDate.toISOString(),
    exitDate: doc.exitDate?.toISOString() ?? null,
    isActive: Boolean(doc.isActive),
  };
}

/**
 * Resolves which employee a request may act on. With the permission, any
 * employee id (or the user's own when none is given); without it, only the
 * user's own employee record — asking for someone else's is "not found".
 */
export async function resolveEmployeeScope(
  user: SessionUser,
  permission: Permission,
  requestedEmployeeId?: string | null,
): Promise<{ employeeId: string; self: boolean }> {
  const own = await getOwnEmployee(user);
  if (hasPermission(user, permission)) {
    if (requestedEmployeeId) {
      if (!Types.ObjectId.isValid(requestedEmployeeId)) throw new NotFoundError("Employee");
      return { employeeId: requestedEmployeeId, self: own?.id === requestedEmployeeId };
    }
    if (own) return { employeeId: own.id, self: true };
    throw new NotFoundError("Employee");
  }
  if (!own) throw new ForbiddenError("Your login is not linked to an employee record. Ask HR to link it.");
  if (requestedEmployeeId && requestedEmployeeId !== own.id) throw new NotFoundError("Employee");
  return { employeeId: own.id, self: true };
}
