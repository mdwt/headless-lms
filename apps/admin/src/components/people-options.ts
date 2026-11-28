import type { PickerPerson } from "@/app/(dashboard)/settings/team/actions";

export function peopleOptions(people: PickerPerson[]) {
  return people.map((p) => ({ value: p.id, label: p.name, description: p.email ?? undefined }));
}
