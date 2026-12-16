import { z } from 'zod';
import { createFolderStore } from './folder-store';

export const ORGANIZER = 'downloadOrganizer';
export const ORGANIZED = 'organizedDownloads';
export const RESUME_ORGANIZER = 'resumeOrganizer';
export const ORGANIZER_OFFERED = 'organizerInvite';
export const DISMISS_ORGANIZER = 'dismissOrganizer';
export const inboxStore = () => createFolderStore(globalThis.indexedDB, 'inbox');
export const OrganizerSettings = z.object({
  root: z.number(),
  directPath: z.string().min(1).optional(),
  inbox: z.number(),
  paper: z.boolean(),
  report: z.boolean(),
  mode: z.enum(['flat', 'existing', 'create']),
  external: z.boolean(),
  notify: z.boolean(),
});
export type OrganizerSettings = z.infer<typeof OrganizerSettings>;
export const Receipt = z.object({
  at: z.number(),
  folder: z.string(),
  file: z.string(),
  status: z.enum(['saved', 'fallback', 'failed']),
});
export type Receipt = z.infer<typeof Receipt>;
export const receipts = (raw: unknown) => z.array(Receipt).catch([]).parse(raw);
