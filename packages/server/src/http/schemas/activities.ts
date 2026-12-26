// Course modules + activities resource schemas. A module holds an ordered list
// of activities directly; each activity is a uniform, orderable unit placing an
// opaque settings blob at a position (`seq`) with a set of linked assets.
import { z } from 'zod';
import {
  activityDetailSchema,
  activityListItemSchema,
  moduleListItemSchema,
  saveActivityInputSchema,
  updateActivityInputSchema,
  idSchema,
} from '@headless-lms/core/schemas';

export const ActivityListItem = activityListItemSchema;
export type ActivityListItem = z.infer<typeof ActivityListItem>;

export const ActivityDetail = activityDetailSchema;
export type ActivityDetail = z.infer<typeof ActivityDetail>;

export const ModuleListItem = moduleListItemSchema;
export type ModuleListItem = z.infer<typeof ModuleListItem>;

export const ModuleList = z.array(ModuleListItem);
export type ModuleList = z.infer<typeof ModuleList>;

export const ActivityList = z.array(ActivityListItem);
export type ActivityList = z.infer<typeof ActivityList>;

export const CourseIdPathParam = z.object({ courseId: z.string().describe('The course id.') });
export type CourseIdPathParam = z.infer<typeof CourseIdPathParam>;

export const ModulePathParam = z.object({ moduleId: z.string().describe('The module id.') });
export type ModulePathParam = z.infer<typeof ModulePathParam>;

export const ActivityPathParam = z.object({
  activityId: z.string().describe('The activity id.'),
});
export type ActivityPathParam = z.infer<typeof ActivityPathParam>;

export const CreateModule = z.object({ title: z.string().min(1).max(200) }).strict();
export type CreateModule = z.infer<typeof CreateModule>;

export const UpdateModule = z.object({ title: z.string().min(1).max(200) }).strict();
export type UpdateModule = z.infer<typeof UpdateModule>;

export const ReorderInput = z
  .object({
    orderedIds: z.array(idSchema).max(500).describe('Every id in the collection, in the new order'),
  })
  .strict();
export type ReorderInput = z.infer<typeof ReorderInput>;

export const MoveActivity = z
  .object({
    moduleId: idSchema.describe('The module to move the activity into, in the same course.'),
    position: z
      .number()
      .int()
      .min(0)
      .describe(
        'Where the activity sits in that module, counting from 0. A position past the last one puts it last.',
      ),
  })
  .strict();
export type MoveActivity = z.infer<typeof MoveActivity>;

export const SaveActivity = saveActivityInputSchema
  .extend({
    settings: saveActivityInputSchema.shape.settings.describe(
      'The whole settings of the activity: a free-form JSON object holding its title, content, completion rule and `published` (false makes it a draft). Leaving it out, or null, stores null.',
    ),
    assetIds: saveActivityInputSchema.shape.assetIds.describe(
      'The library files the activity uses, in order. A video may still be `processing`; every other file must be `ready`. Leaving it out records none.',
    ),
  })
  .strict();
export type SaveActivity = z.infer<typeof SaveActivity>;

export const UpdateActivity = updateActivityInputSchema
  .extend({
    settings: updateActivityInputSchema.shape.settings.describe(
      'Settings to change, as free-form JSON keys such as `title`, `content`, `completion` and `published` (false makes it a draft). Each key sent replaces that key of the stored settings; keys left out keep their stored value. Leaving `settings` out keeps all of them.',
    ),
    assetIds: updateActivityInputSchema.shape.assetIds.describe(
      'The library files the activity uses, in order. A video may still be `processing`; every other file must be `ready`. Replaces the recorded files; leaving it out keeps them.',
    ),
  })
  .strict();
export type UpdateActivity = z.infer<typeof UpdateActivity>;
