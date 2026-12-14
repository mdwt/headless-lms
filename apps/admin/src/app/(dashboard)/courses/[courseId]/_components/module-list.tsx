"use client";

import { useRef, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import { Check, GripVertical, Plus, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RowActions } from "@/components/data-table/row-actions";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { isRefusal, UNREACHABLE, type Refusal } from "@/lib/api/refusal";
import type { ActivityNode, ModuleTree } from "@/lib/api/types";
import { cn } from "@/lib/utils";

import { ItemRow } from "./item-row";
import { NewActivityDialog } from "./new-activity-dialog";
import {
  createModuleAction,
  deleteModuleAction,
  moveActivityAction,
  reorderActivitiesAction,
  reorderModulesAction,
  updateModuleAction,
} from "../actions";

function useDndSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

const keepModuleInList: Modifier = (args) =>
  args.active?.data.current?.type === "module"
    ? restrictToParentElement(args)
    : args.transform;

const DND_MODIFIERS: Modifier[] = [restrictToVerticalAxis, keepModuleInList];

const zoneId = (moduleId: string) => `zone:${moduleId}`;

const detectCollisions: CollisionDetection = (args) => {
  if (args.active.data.current?.type === "module") {
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (c) => c.data.current?.type === "module",
      ),
    });
  }
  const targets = args.droppableContainers.filter((c) => c.data.current?.type !== "module");
  const hits = pointerWithin({ ...args, droppableContainers: targets });
  const rows = hits.filter((h) => !String(h.id).startsWith("zone:"));
  if (rows.length) return rows;
  if (hits.length) return hits;
  return closestCenter({ ...args, droppableContainers: targets });
};

// ---------------------------------------------------------------------------
// One module: sortable card + its own item DnD context.
// ---------------------------------------------------------------------------

function SortableModule({
  module,
  courseId,
  index,
  canEdit,
  modules,
  onMoveItem,
}: {
  module: ModuleTree;
  courseId: string;
  index: number;
  canEdit: boolean;
  modules: ModuleTree[];
  onMoveItem: (activityId: string, moduleId: string) => void;
}) {
  const [isPending, startTransition] = useTransition();

  const items = module.activities;
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(module.title);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [newItemOpen, setNewItemOpen] = useState(false);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: module.id,
    disabled: !canEdit,
    data: { type: "module" },
  });

  const { setNodeRef: setZoneRef } = useDroppable({
    id: zoneId(module.id),
    disabled: !canEdit,
    data: { type: "zone", moduleId: module.id },
  });

  function saveTitle() {
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!next || next === module.title) {
      setTitleDraft(module.title);
      return;
    }
    startTransition(async () => {
      try {
        const modules = await updateModuleAction(module.id, next);
        if (isRefusal(modules)) {
          toast.error("Something went wrong", { description: modules.refused });
          setTitleDraft(module.title);
          return;
        }
        toast.success("Module renamed");
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Something went wrong", { description: UNREACHABLE });
        setTitleDraft(module.title);
      }
    });
  }

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "rounded-card border border-line bg-surface",
        isDragging && "relative z-10 shadow-lg",
      )}
    >
      <div className="flex items-center gap-3 border-b border-line px-3 py-2.5">
        {canEdit ? (
          <button
            type="button"
            aria-label="Reorder module"
            className="grid size-7 shrink-0 cursor-grab pointer-coarse:size-11 touch-none place-items-center rounded-md text-ink-4 outline-none transition-colors hover:bg-hover hover:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring/40 active:cursor-grabbing"
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-4" />
          </button>
        ) : (
          <span className="w-7 shrink-0" aria-hidden />
        )}

        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-surface-2 text-xs font-medium text-ink-3 tabular-nums">
          {index + 1}
        </span>

        {editingTitle ? (
          <div className="flex flex-1 items-center gap-1.5">
            <Input
              value={titleDraft}
              autoFocus
              onChange={(e) => setTitleDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveTitle();
                if (e.key === "Escape") {
                  setTitleDraft(module.title);
                  setEditingTitle(false);
                }
              }}
              className="h-8"
            />
            <Button size="icon-sm" variant="ghost" aria-label="Save title" onClick={saveTitle}>
              <Check className="size-4" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Cancel"
              onClick={() => {
                setTitleDraft(module.title);
                setEditingTitle(false);
              }}
            >
              <X className="size-4" />
            </Button>
          </div>
        ) : (
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => canEdit && setEditingTitle(true)}
            className={cn(
              "min-w-0 flex-1 truncate rounded-md py-1 text-left text-sm font-medium text-ink outline-none",
              canEdit && "hover:text-brand focus-visible:ring-2 focus-visible:ring-ring/40",
            )}
          >
            {module.title}
          </button>
        )}

        <span className="shrink-0 text-xs text-ink-4 tabular-nums">
          {module.activities.length} {module.activities.length === 1 ? "activity" : "activities"}
        </span>

        {canEdit ? (
          <RowActions label="Module actions">
            <DropdownMenuItem onClick={() => setEditingTitle(true)}>Rename</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setNewItemOpen(true)}>Add activity</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="danger" onClick={() => setConfirmOpen(true)}>
              Delete module
            </DropdownMenuItem>
          </RowActions>
        ) : null}
      </div>

      <div ref={setZoneRef} className="px-2 py-2">
        {items.length === 0 ? (
          <p className="px-2 py-4 text-center text-sm text-ink-4">
            No content yet{canEdit ? " — add an activity below." : "."}
          </p>
        ) : (
          <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            <div className="flex flex-col gap-0.5">
              {items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  courseId={courseId}
                  canEdit={canEdit}
                  moduleId={module.id}
                  modules={modules}
                  onMove={onMoveItem}
                />
              ))}
            </div>
          </SortableContext>
        )}

        {canEdit ? (
          <div className="flex items-center gap-2 px-1 pt-2">
            <Button size="sm" variant="secondary" onClick={() => setNewItemOpen(true)}>
              <Plus className="size-4" />
              Add activity
            </Button>
          </div>
        ) : null}
      </div>

      {canEdit ? (
        <>
          <NewActivityDialog
            open={newItemOpen}
            onOpenChange={setNewItemOpen}
            moduleId={module.id}
          />
          <ConfirmDialog
            open={confirmOpen}
            onOpenChange={setConfirmOpen}
            title="Delete module"
            description={
              <>
                Delete <span className="font-medium text-ink">{module.title}</span> and its{" "}
                {module.activities.length}{" "}
                {module.activities.length === 1 ? "activity" : "activities"}? This can&apos;t be
                undone.
              </>
            }
            confirmLabel="Delete module"
            pending={isPending}
            onConfirm={() => {
              startTransition(async () => {
                try {
                  const modules = await deleteModuleAction(module.id);
                  if (isRefusal(modules)) {
                    toast.error("Something went wrong", { description: modules.refused });
                    return;
                  }
                  toast.success("Module deleted");
                  setConfirmOpen(false);
                } catch (e) {
                  unstable_rethrow(e);
                  toast.error("Something went wrong", { description: UNREACHABLE });
                }
              });
            }}
          />
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inline "Add module" composer.
// ---------------------------------------------------------------------------

export function ModuleComposer({ courseId }: { courseId: string }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [isPending, startTransition] = useTransition();

  function submit() {
    const next = title.trim();
    if (!next) return;
    startTransition(async () => {
      try {
        const modules = await createModuleAction(courseId, next);
        if (isRefusal(modules)) {
          toast.error("Something went wrong", { description: modules.refused });
          return;
        }
        toast.success("Module added");
        setTitle("");
        setOpen(false);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Something went wrong", { description: UNREACHABLE });
      }
    });
  }

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Plus className="size-4" />
        Add module
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-2 rounded-card border border-line bg-surface p-2">
      <Input
        value={title}
        autoFocus
        placeholder="Module title"
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") {
            setTitle("");
            setOpen(false);
          }
        }}
      />
      <Button variant="secondary" onClick={submit} disabled={!title.trim() || isPending}>
        Add
      </Button>
      <Button
        variant="ghost"
        onClick={() => {
          setTitle("");
          setOpen(false);
        }}
        disabled={isPending}
      >
        Cancel
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The list: sortable modules + composer.
// ---------------------------------------------------------------------------

export function ModuleList({
  courseId,
  modules,
  canEdit,
}: {
  courseId: string;
  modules: ModuleTree[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const sensors = useDndSensors();
  const [, startTransition] = useTransition();
  const [ordered, setOrdered] = useState<ModuleTree[]>(modules);
  const [serverModules, setServerModules] = useState<ModuleTree[]>(modules);

  // Re-sync local ordering when the server returns a new module set (e.g. after
  // a revalidated Server Action streams fresh props down).
  if (modules !== serverModules) {
    setServerModules(modules);
    setOrdered(modules);
  }

  const origin = useRef<{ moduleId: string; ids: string[] } | null>(null);

  function moduleOfItem(list: ModuleTree[], itemId: string) {
    return list.find((m) => m.activities.some((a) => a.id === itemId));
  }

  function persist(action: () => Promise<ModuleTree[] | Refusal>) {
    startTransition(async () => {
      try {
        const result = await action();
        if (isRefusal(result)) {
          toast.error("Something went wrong", { description: result.refused });
          router.refresh();
        }
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Something went wrong", { description: UNREACHABLE });
        router.refresh(); // reconcile local order with the server
      }
    });
  }

  function moveItem(activityId: string, moduleId: string) {
    const source = moduleOfItem(ordered, activityId);
    const target = ordered.find((m) => m.id === moduleId);
    const item = source?.activities.find((a) => a.id === activityId);
    if (!source || !target || !item || source.id === target.id) return;
    const position = target.activities.length;
    setOrdered(
      ordered.map((m) =>
        m.id === source.id
          ? { ...m, activities: m.activities.filter((a) => a.id !== activityId) }
          : m.id === target.id
            ? { ...m, activities: [...m.activities, item] }
            : m,
      ),
    );
    persist(() => moveActivityAction(activityId, moduleId, position));
  }

  function handleDragStart(e: DragStartEvent) {
    if (e.active.data.current?.type === "module") return;
    const source = moduleOfItem(ordered, String(e.active.id));
    origin.current = source
      ? { moduleId: source.id, ids: source.activities.map((a) => a.id) }
      : null;
  }

  function handleDragOver(e: DragOverEvent) {
    const { active, over } = e;
    if (!over || active.data.current?.type === "module") return;
    const activeId = String(active.id);
    const source = moduleOfItem(ordered, activeId);
    const overType = over.data.current?.type;
    const target =
      overType === "zone"
        ? ordered.find((m) => m.id === over.data.current?.moduleId)
        : moduleOfItem(ordered, String(over.id));
    if (!source || !target || source.id === target.id) return;
    const item = source.activities.find((a) => a.id === activeId);
    if (!item) return;
    const rest = target.activities;
    let at = rest.length;
    if (overType !== "zone") {
      const overIndex = rest.findIndex((a) => a.id === over.id);
      const translated = active.rect.current.translated;
      const below = translated ? translated.top > over.rect.top + over.rect.height / 2 : false;
      at = overIndex + (below ? 1 : 0);
    }
    setOrdered(
      ordered.map((m) =>
        m.id === source.id
          ? { ...m, activities: m.activities.filter((a) => a.id !== activeId) }
          : m.id === target.id
            ? { ...m, activities: [...rest.slice(0, at), item, ...rest.slice(at)] }
            : m,
      ),
    );
  }

  function handleDragCancel() {
    origin.current = null;
    setOrdered(serverModules);
  }

  function handleItemDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    const from = origin.current;
    origin.current = null;
    const activeId = String(active.id);
    let list = ordered;
    let current = moduleOfItem(list, activeId);
    if (!from || !current) return;
    if (over && over.id !== active.id && over.data.current?.type === "item") {
      const oldIndex = current.activities.findIndex((a) => a.id === activeId);
      const newIndex = current.activities.findIndex((a) => a.id === over.id);
      if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
        const reordered = arrayMove(current.activities, oldIndex, newIndex);
        const currentId = current.id;
        list = list.map((m) => (m.id === currentId ? { ...m, activities: reordered } : m));
        current = list.find((m) => m.id === currentId)!;
        setOrdered(list);
      }
    }
    const ids = current.activities.map((a) => a.id);
    if (current.id !== from.moduleId) {
      persist(() => moveActivityAction(activeId, current.id, ids.indexOf(activeId)));
    } else if (ids.join() !== from.ids.join()) {
      persist(() => reorderActivitiesAction(current.id, ids));
    }
  }

  function handleDragEnd(e: DragEndEvent) {
    if (e.active.data.current?.type !== "module") {
      handleItemDragEnd(e);
      return;
    }
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = ordered.findIndex((m) => m.id === active.id);
    const newIndex = ordered.findIndex((m) => m.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    const next = arrayMove(ordered, oldIndex, newIndex);
    // Optimistic: reflect the new order immediately, persist in the background.
    setOrdered(next);
    const orderedIds = next.map((m) => m.id);
    persist(() => reorderModulesAction(courseId, orderedIds));
  }

  if (ordered.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-card border border-dashed border-line bg-surface-2 px-6 py-12 text-center">
        <p className="text-sm font-medium text-ink">No modules yet</p>
        <p className="max-w-sm text-sm text-ink-3 text-pretty">
          {canEdit
            ? "Start building this course by adding your first module."
            : "This course doesn't have any content yet."}
        </p>
        {canEdit ? <ModuleComposer courseId={courseId} /> : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <DndContext
        id="course-modules"
        sensors={sensors}
        collisionDetection={detectCollisions}
        modifiers={DND_MODIFIERS}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <SortableContext items={ordered.map((m) => m.id)} strategy={verticalListSortingStrategy}>
          <div className="flex flex-col gap-3">
            {ordered.map((module, i) => (
              <SortableModule
                key={module.id}
                module={module}
                index={i}
                courseId={courseId}
                canEdit={canEdit}
                modules={ordered}
                onMoveItem={moveItem}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      {canEdit ? (
        <div className="pt-1">
          <ModuleComposer courseId={courseId} />
        </div>
      ) : null}
    </div>
  );
}
