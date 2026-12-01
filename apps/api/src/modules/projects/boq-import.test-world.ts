import type { BoqCells, BoqMapping } from '@vento/shared'
import type { ProjectsClient } from './projects.test-world'

// Staging a BoQ file as the browser would (decision 0033): start, the rows in batches, check.

export const MAPPING: BoqMapping = {
  itemRef: 'A',
  description: 'B',
  unit: 'C',
  quantity: 'D',
  rate: 'E',
  amount: 'F',
  material: 'G',
  area: 'H',
}

export const SHA = 'a'.repeat(64)

/** A small QS file: a title block's heading, two bills, a subtotal, a typo and a new material. */
export const SAMPLE: BoqCells[] = [
  { description: 'Bill No. 2: Substructure' },
  {
    itemRef: '2.1',
    description: 'Excavation to reduced level',
    unit: 'm³',
    quantity: '400',
    rate: '3,500',
  },
  {
    itemRef: '2.2',
    description: 'Cement for foundations',
    unit: 'bag',
    quantity: '600',
    rate: '8,600',
    material: 'Cement 42.5R',
  },
  { description: 'Total carried to collection', amount: '6,560,000.00' },
  { description: 'Bill No. 9: Sundries' },
  {
    itemRef: '4.1',
    description: 'Blockwork 9 inch',
    unit: 'pc',
    quantity: '12,000',
    rate: '550',
    material: 'Sandcrete blocks 9″',
  },
  { itemRef: '4.2', description: 'Formwork to slabs', unit: 'm²', quantity: '600', rate: '9,8OO' },
]

/** Starts a job and sends `cells` from row 7 on, in batches of `batch`; returns the job id. */
export async function stage(
  client: ProjectsClient,
  projectId: string,
  cells: readonly BoqCells[] = SAMPLE,
  options: { batch?: number; fileName?: string; sha?: string } = {},
): Promise<string> {
  const { jobId } = await client.projects.boqImport.start({
    projectId,
    fileName: options.fileName ?? 'VG2-BoQ-rev3.xlsx',
    fileBytes: 48_213,
    fileSha256: options.sha ?? SHA,
    sheetName: 'Bill of quantities',
    headerRow: 6,
    mapping: MAPPING,
    rowCount: cells.length,
  })
  const rows = cells.map((c, i) => ({ rowNumber: i + 7, cells: c }))
  const batch = options.batch ?? 500
  for (let i = 0; i < rows.length; i += batch) {
    await client.projects.boqImport.addRows({ jobId, rows: rows.slice(i, i + batch) })
  }
  return jobId
}
