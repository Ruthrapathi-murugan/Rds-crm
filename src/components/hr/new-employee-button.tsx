"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmployeeFormSheet } from "./employee-form-sheet";

export function NewEmployeeButton({ canEditSalary, departments }: { canEditSalary: boolean; departments: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> Add employee
      </Button>
      <EmployeeFormSheet open={open} onOpenChange={setOpen} canEditSalary={canEditSalary} departments={departments} />
    </>
  );
}
