import { screen, within } from '@testing-library/react'
import type { ParcelCandidate } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { parcelCandidatesQuery } from '../projects-queries'
import { LinkParcelForm } from './link-parcel-form'
import { projectFixture } from './project.fixture'

const pid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`
const candidate = (n: number, name: string, o: Partial<ParcelCandidate> = {}): ParcelCandidate => ({
  parcelId: pid(300 + n),
  reference: `P-00${n}`,
  name,
  status: 'titled',
  entityId: pid(2),
  entityName: 'Victoria Gardens Dev. Ltd',
  otherCompany: false,
  notAcquired: false,
  blocked: false,
  encumbered: false,
  linkedTo: [],
  ...o,
})

describe('Link parcel', () => {
  it('lists clean parcels first, then those with notes, and mutes one already linked', () => {
    const here = candidate(1, 'Plot 22, Folu Ayo')
    const project = projectFixture({
      parcels: {
        items: [
          {
            parcelId: here.parcelId,
            name: here.name,
            reference: here.reference,
            status: 'titled',
            archived: false,
            entityName: here.entityName,
            otherCompany: false,
            notAcquired: false,
          },
        ],
        hiddenCount: 0,
      },
    })
    const rows = [
      here,
      candidate(2, 'Idu family land', { notAcquired: true }),
      candidate(3, 'Lekki plot'),
    ]
    renderWithMe(
      <LinkParcelForm project={project} onClose={() => {}} />,
      testMe('project_manager'),
      undefined,
      (qc) =>
        qc.setQueryData(parcelCandidatesQuery(project.id, '').queryKey, {
          items: rows,
          page: 1,
          pageSize: 20,
          total: rows.length,
        }),
    )

    const items = screen.getAllByRole('listitem')
    expect(items.map((li) => li.textContent?.split(' · ')[0])).toEqual([
      'Lekki plot',
      'Idu family land',
      'Plot 22, Folu Ayo',
    ])
    const linked = within(items[2] as HTMLElement).getByRole('button')
    expect(linked).toHaveAttribute('aria-disabled', 'true')
    expect(within(linked).getByText('Already linked to this project')).toBeInTheDocument()
  })
})
