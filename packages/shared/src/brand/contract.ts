import { platform } from '../common/errors'
import {
  brandingPreview,
  brandingPreviewInput,
  brandingView,
  getBrandingInput,
  saveBrandingInput,
  saveCompanyBrandingInput,
} from './branding-schema'

// Company branding (Sales slice 3, plan §5–§6): platform, no flag. Settings view reads it;
// Settings edit with every company changes the organization's; Settings edit with access to that
// company changes a company's own.
export const brandingContract = {
  /** settings.view. NOT_FOUND for a company outside the member's access. */
  get: platform.input(getBrandingInput).output(brandingView),
  /**
   * settings.edit with every company. CONFLICT `stale`; BAD_REQUEST `file_unavailable`,
   * `logo_invalid`, `colour_invalid`.
   */
  save: platform.input(saveBrandingInput).output(brandingView),
  /** settings.edit with access to that company. As save; `same` deletes the company's own row. */
  saveCompany: platform.input(saveCompanyBrandingInput).output(brandingView),
  /** settings.edit. Nothing stored. TOO_MANY_REQUESTS past 60 a minute per person. */
  preview: platform.input(brandingPreviewInput).output(brandingPreview),
}
