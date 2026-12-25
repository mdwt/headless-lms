import { z } from "zod";

export const courseFormSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(120, "Keep it under 120 characters"),
  category: z.string().trim().max(100, "Keep it under 100 characters"),
  description: z.string().trim().max(600, "Keep it under 600 characters").optional(),
});

export type CourseFormValues = z.infer<typeof courseFormSchema>;
