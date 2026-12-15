import { LETTER_TERMS_PLACEHOLDER, type LetterHead } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { contacts, entities, projectLetterTerms, projects, units, unitTypes } from '@/db/schema'
import { brandFor } from '@/modules/branding/brand-for'
import type { SubscriptionRecord } from './subscription-access'

// What every buyer letter prints about the sale (decision 0037), read inside the transaction that
// issues it: the developer's branding and company, the buyer (name and address only), the unit,
// the project, its title stage and its letter terms. Each letter kind adds its own blocks.

/** The letterhead fields that come from the database, not from the letter's own row. */
export type LetterFacts = Pick<
  LetterHead,
  'brand' | 'company' | 'buyer' | 'unit' | 'project' | 'titleStage' | 'terms'
>

/** "Ikoyi, Eti-Osa, Lagos": the project's location line. */
export function locationOf(p: { area: string | null; lga: string; state: string }): string {
  return [p.area, p.lga, p.state].filter(Boolean).join(', ')
}

/** "C of O granted" when every parcel the project is built on has its C of O; else null. */
export async function titleStageOf(
  tx: DbOrTx,
  organizationId: string,
  projectId: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ granted: boolean }>(sql`
    select count(*) > 0 and bool_and(exists (select 1 from title_stages t
        where t.organization_id = pp.organization_id and t.parcel_id = pp.parcel_id
          and t.type = 'c_of_o' and t.status = 'granted')) as granted
    from project_parcels pp
    where pp.organization_id = ${organizationId} and pp.project_id = ${projectId}`)
  return rows[0]?.granted ? 'C of O granted' : null
}

export async function letterFacts(
  tx: DbOrTx,
  organizationId: string,
  sub: SubscriptionRecord,
): Promise<LetterFacts> {
  const [facts] = await tx
    .select({
      projectName: projects.name,
      area: projects.area,
      lga: projects.lga,
      state: projects.state,
      companyName: entities.name,
      rcNumber: entities.rcNumber,
      tin: entities.tin,
      buyerName: contacts.name,
      buyerAddress: contacts.address,
      unitNumber: units.number,
      sizeSqm: units.sizeSqm,
      typeName: unitTypes.name,
      block: sql<string | null>`(select a.name from project_areas a
        where a.organization_id = ${units.organizationId} and a.id = ${units.areaId})`,
      organizationName: sql<string>`(select o.name from organizations o where o.id = ${sub.organizationId})`,
      terms: projectLetterTerms.body,
    })
    .from(projects)
    .innerJoin(
      entities,
      and(eq(entities.organizationId, projects.organizationId), eq(entities.id, projects.entityId)),
    )
    .innerJoin(
      units,
      and(eq(units.organizationId, projects.organizationId), eq(units.id, sub.unitId)),
    )
    .innerJoin(
      unitTypes,
      and(eq(unitTypes.organizationId, units.organizationId), eq(unitTypes.id, units.unitTypeId)),
    )
    .innerJoin(
      contacts,
      and(eq(contacts.organizationId, projects.organizationId), eq(contacts.id, sub.contactId)),
    )
    .leftJoin(
      projectLetterTerms,
      and(
        eq(projectLetterTerms.organizationId, projects.organizationId),
        eq(projectLetterTerms.projectId, projects.id),
      ),
    )
    .where(and(eq(projects.organizationId, organizationId), eq(projects.id, sub.projectId)))
  if (!facts) throw new Error('letterFacts: the subscription has no project')
  const brand = await brandFor(tx, organizationId, sub.entityId)
  return {
    brand: {
      primary: brand.colours.primary,
      onPrimary: brand.colours.onPrimary,
      accent: brand.colours.accent,
      logoFileId: brand.logoFileId,
      tagline: brand.tagline,
      contact: brand.contact
        ? {
            phone: brand.contact.phone,
            email: brand.contact.email,
            address: brand.contact.address,
            website: brand.contact.website,
          }
        : null,
    },
    company: {
      name: facts.companyName,
      rcNumber: facts.rcNumber,
      tin: facts.tin,
      organizationName: facts.organizationName,
    },
    buyer: { name: facts.buyerName, address: facts.buyerAddress },
    unit: {
      number: facts.unitNumber,
      typeName: facts.typeName,
      sizeSqm: facts.sizeSqm,
      block: facts.block,
    },
    project: { name: facts.projectName, location: locationOf(facts) },
    titleStage: await titleStageOf(tx, organizationId, sub.projectId),
    terms: facts.terms
      ? { body: facts.terms, isPlaceholder: false }
      : { body: LETTER_TERMS_PLACEHOLDER, isPlaceholder: true },
  }
}
