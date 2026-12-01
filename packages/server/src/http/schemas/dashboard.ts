// Dashboard / overview resource schemas.
import { z } from 'zod';

export const OverviewStats = z.object({
  publishedCourses: z.number().int(),
  draftCourses: z.number().int(),
  activeStudents: z.number().int(),
  expiringSoon: z.number().int(),
  upcomingEvents: z.number().int().describe('Published events that have not ended'),
});
export type OverviewStats = z.infer<typeof OverviewStats>;
