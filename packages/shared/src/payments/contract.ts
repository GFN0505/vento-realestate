import { z } from 'zod'
import { forFeature } from '../common/errors'
import {
  createPlanTemplateInput,
  listPlanTemplatesInput,
  planTemplateById,
  planTemplateList,
  planTemplateRow,
  planTemplatesForProject,
  planTemplatesForProjectInput,
  updatePlanTemplateInput,
} from './plans-schema'
import { scheduleInput, scheduleResult } from './schedule-schema'

// Payments slice 1 (plan §5). Plans and schedules ride the `sales` flag under `sales.*`: the plan
// step is part of selling. Reads need Sales view; writes need Settings edit with every company
// ("Only owners and admins change payment plans.").
const sales = forFeature('sales')

export const planTemplatesContract = {
  /** sales.view. Live (default) or retired, A–Z, with "In use" counts and the default. */
  list: sales.input(listPlanTemplatesInput).output(planTemplateList),
  /** sales.view. Live templates offered on a project the viewer can see. NOT_FOUND (project). */
  forProject: sales.input(planTemplatesForProjectInput).output(planTemplatesForProject),
  /**
   * settings.edit with every company. CONFLICT `name_taken`, `too_many_templates`; NOT_FOUND
   * for a project outside the organization.
   */
  create: sales.input(createPlanTemplateInput).output(planTemplateRow),
  /**
   * settings.edit with every company. Never changes a subscription (they copied it). CONFLICT
   * `stale`, `name_taken`, `template_retired`, `default_retire` (unsetting the default).
   */
  update: sales.input(updatePlanTemplateInput).output(planTemplateRow),
  /** settings.edit with every company. Idempotent (Undo is restore). CONFLICT `default_retire`. */
  retire: sales.input(planTemplateById).output(planTemplateRow),
  /** settings.edit with every company. Idempotent. CONFLICT `name_taken`, `too_many_templates`. */
  restore: sales.input(planTemplateById).output(planTemplateRow),
  /** settings.edit with every company. CONFLICT `template_in_use`, `default_retire`. */
  remove: sales.input(planTemplateById).output(z.void()),
  /** settings.edit with every company. CONFLICT `template_retired`. */
  setDefault: sales.input(planTemplateById).output(planTemplateRow),
}

export const schedulesContract = {
  /**
   * sales.view. The shared `buildSchedule` on the server: the same rows, totals, errors and
   * digest the browser works out. Nothing is read or written.
   */
  preview: sales.input(scheduleInput).output(scheduleResult),
}
