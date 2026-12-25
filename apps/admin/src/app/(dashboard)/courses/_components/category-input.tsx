import type { ComponentProps } from "react";

import { Input } from "@/components/ui/input";

export function CategoryInput({
  id,
  categories,
  ...props
}: Omit<ComponentProps<typeof Input>, "list"> & { id: string; categories: string[] }) {
  const listId = `${id}-options`;
  return (
    <>
      <Input id={id} list={listId} autoComplete="off" {...props} />
      <datalist id={listId}>
        {categories.map((category) => (
          <option key={category} value={category} />
        ))}
      </datalist>
    </>
  );
}
