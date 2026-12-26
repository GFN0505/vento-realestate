import { CompanyPick } from '../company-pick'
import { BOOKS_COPY } from './books-words'

/** All companies: one card per company in scope with where its books stand (`CompanyPick`). */
export function BooksCompanies() {
  return <CompanyPick title={BOOKS_COPY.title} description={BOOKS_COPY.allCompanies} />
}
