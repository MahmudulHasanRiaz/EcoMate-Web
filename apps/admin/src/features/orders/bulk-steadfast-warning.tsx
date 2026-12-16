export function BulkSteadfastDefaultWarning({
  courier,
  setCount,
}: {
  courier: string
  setCount: number
}) {
  // Multiple Courier Accounts: bulk dispatch groups orders by their
  // channel-resolved account (assignment -> default -> legacy); there is
  // no account picker at send. Note it visibly when >1 accounts exist so
  // staff know bookings may split across accounts.
  if (courier !== 'steadfast' || setCount <= 1) return null
  return (
    <p
      role='note'
      className='basis-full w-full text-center text-[11px] text-amber-600 dark:text-amber-400'
    >
      Bulk books each order with its channel-assigned Steadfast account (default if unassigned)
    </p>
  )
}
