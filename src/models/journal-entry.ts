import { Schema } from "mongoose";
import { JOURNAL_SOURCE_TYPES } from "@/lib/constants";
import { objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/** One side of a journal entry: exactly one of debit or credit is positive. */
const journalLineSchema = new Schema(
  {
    account: objectIdRef("LedgerAccount", true),
    debitPaise: paiseField(),
    creditPaise: paiseField(),
    memo: trimmedString(300),
    /** Bank reconciliation: set when this line was matched to a bank statement. */
    reconciledAt: { type: Date },
    reconciledBy: objectIdRef("User"),
  },
  { _id: true },
);

/**
 * Double-entry journal. Entries are immutable once posted: corrections are
 * made with a reversing entry (`reversalOf`), never by editing or deleting.
 *
 * `source` ties an automatic posting to the record that caused it; the
 * unique index on (type, id, event) makes duplicate postings impossible
 * even under concurrent requests.
 */
const journalEntrySchema = new Schema(
  {
    entryNumber: { type: String, required: true, unique: true },
    date: { type: Date, required: true },
    narration: trimmedString(500, true),
    source: {
      type: new Schema(
        {
          type: { type: String, enum: JOURNAL_SOURCE_TYPES, required: true },
          id: { type: Schema.Types.ObjectId },
          /** What happened to the source, e.g. "issued", "paid", "issued:reversal". */
          event: { type: String, required: true, maxlength: 80 },
          /** Human-readable reference (invoice number, employee name, …). */
          label: trimmedString(200),
        },
        { _id: false },
      ),
      required: true,
    },
    lines: {
      type: [journalLineSchema],
      validate: { validator: (lines: unknown[]) => lines.length >= 2, message: "A journal entry needs at least two lines" },
    },
    totalPaise: paiseField({ required: true }),
    reversalOf: objectIdRef("JournalEntry"),
    reversedBy: objectIdRef("JournalEntry"),
    createdBy: objectIdRef("User"),
  },
  { timestamps: true },
);

journalEntrySchema.index(
  { "source.type": 1, "source.id": 1, "source.event": 1 },
  { unique: true, partialFilterExpression: { "source.id": { $type: "objectId" } } },
);
journalEntrySchema.index({ date: -1, _id: -1 });
journalEntrySchema.index({ "lines.account": 1, date: 1 });

export type JournalEntryDoc = LeanDoc<typeof journalEntrySchema>;
export const JournalEntryModel = defineModel("JournalEntry", journalEntrySchema);
