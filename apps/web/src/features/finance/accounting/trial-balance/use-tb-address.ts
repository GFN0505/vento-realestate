import { tbRoute } from './tb-route'
import type { TbSearch } from './tb-search'

type Search = TbSearch & { entity?: string }

/** The trial balance's controls write the address, replacing as filters do. */
export function useTbAddress() {
  const navigate = tbRoute.useNavigate()
  return {
    set: (patch: Partial<TbSearch>) =>
      void navigate({
        search: (prev: Search) => ({ ...prev, ...patch, page: undefined }),
        replace: true,
      }),
    page: (page: number) =>
      void navigate({ search: (prev: Search) => ({ ...prev, page: page > 1 ? page : undefined }) }),
  }
}
