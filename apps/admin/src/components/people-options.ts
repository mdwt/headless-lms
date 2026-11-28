import type { PickerPeople, PickerPerson } from "@/app/(dashboard)/settings/team/actions";

export function peopleOptions(people: PickerPeople) {
  const option = (group: string) => (p: PickerPerson) => ({
    value: p.id,
    label: p.name,
    description: p.email ?? undefined,
    group,
  });
  return [...people.team.map(option("Team")), ...people.students.map(option("Students"))];
}
