# Future: online exchange rates

Status: **deferred idea, not implemented**. The initial expense and quantity
model should work offline with manually entered rates and, if practical, CSV
import. Online fetching is not required for the initial data model or calendar.

Later, consider an explicit opt-in source or plugin that supplies dated
conversion records to the same generic conversion mechanism used by manual
rates. Do not make online access implicit or send graph contents to a provider.
A design should address:

- Provider choice, privacy, authentication, network failures, rate limits and
  offline operation; fetched values must identify their source and date.
- Quote direction, precision, rounding, missing days and rates, conflicting
  providers, and whether cross-currency conversion uses a chosen base currency.
- User review or clearly scoped import, guarded persistence, conflict handling,
  duplicates and updates. Never overwrite a user-entered rate silently.
- Historical stability: distinguish a live as-of calculation from a posted
  ledger entry's optional locked rate, and never silently rewrite past amounts.
- Licensing and attribution for any source, plus tests with deterministic fixtures
  rather than mandatory live network access.

No provider, storage grammar, automatic fetching or posting behavior is decided.
