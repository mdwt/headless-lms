import { overviewSchema } from '@headless-lms/core/schemas';
import type { z } from 'zod';

export const Overview = overviewSchema;
export type Overview = z.infer<typeof Overview>;
