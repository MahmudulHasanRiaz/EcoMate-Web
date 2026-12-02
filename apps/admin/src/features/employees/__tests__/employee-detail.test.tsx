import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render } from 'vitest-browser-react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { EmployeeDetailPage } from '../components/employee-detail'
import { toast } from 'sonner'
import { userEvent } from 'vitest/browser'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'emp-1' }),
  Link: ({ children, to, ...rest }: { children?: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>{children}</a>
  ),
}))

vi.mock('@/components/global-search-bar', () => ({ GlobalSearchBar: () => null }))
vi.mock('@/components/theme-switch', () => ({ ThemeSwitch: () => null }))
vi.mock('@/components/profile-dropdown', () => ({ ProfileDropdown: () => null }))
vi.mock('@/components/layout/header', () => ({
  Header: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const mockGet = vi.hoisted(() => vi.fn())
const mockPut = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: mockGet,
    put: mockPut,
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}))

const EMPLOYEE = {
  id: 'emp-1',
  employeeId: 'EMP-0001',
  employmentType: 'full_time',
  status: 'active',
  joiningDate: '2024-01-15T00:00:00.000Z',
  attendanceMethod: 'APP',
  betterAuthUser: { id: 'u1', name: 'John Doe', email: 'john@ecomate.com', role: 'employee', profileStatus: 'active' },
  department: { id: 'dept-1', name: 'Engineering', slug: 'engineering' },
  designation: null,
  accessPreset: null,
}

function mockRoutes(salaryStructure: unknown = null) {
  mockGet.mockImplementation((url: string) => {
    if (url === '/employees/emp-1') {
      return Promise.resolve({ data: EMPLOYEE })
    }
    if (url === '/employees/emp-1/schedule') {
      return Promise.resolve({ data: { days: [5, 6], note: null } })
    }
    if (url === '/departments') {
      return Promise.resolve({ data: { data: [], meta: { total: 0 } } })
    }
    if (url === '/designations') {
      return Promise.resolve({ data: [] })
    }
    if (url === '/employees/emp-1/bank-accounts') {
      // Must be a bare array: the detail page calls .map() on it directly.
      return Promise.resolve({ data: [] })
    }
    if (url === '/payroll/salary-structure/emp-1') {
      return Promise.resolve({ data: salaryStructure })
    }
    if (url === '/payroll/salary-structure/history/emp-1') {
      // Must be a bare array: SalaryHistoryCard maps over it.
      return Promise.resolve({ data: [] })
    }
    if (url === '/employees/emp-1/leave-balances') {
      return Promise.resolve({ data: [] })
    }
    if (url === '/hr/shifts/employees/emp-1/rotation') {
      return Promise.resolve({ data: { employeeId: 'emp-1', rotation: [] } })
    }
    if (url === '/hr/attendance/today') {
      return Promise.resolve({
        data: { state: 'none', workedMinutes: 0, breakMinutes: 0 },
      })
    }
    if (url === '/employees') {
      return Promise.resolve({
        data: { data: [EMPLOYEE], meta: { total: 1, page: 1, perPage: 10, totalPages: 1 } },
      })
    }
    return Promise.resolve({ data: { data: [], meta: { total: 0 } } })
  })
}

function wrap(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

/**
 * Regression guard for "Rendered more hooks than during the previous render".
 *
 * Five hooks (shift rotation, leave balances, today state, salary structure and
 * the full-edit dialog state) used to sit BELOW the loading and error early
 * returns. On a cold navigation the first render returned early and ran 14
 * hooks; once the employee query resolved the component ran 20 and React threw,
 * so the page showed a 500. It only reproduced on the first click after a
 * browser reload because a cached query skips the loading branch entirely.
 *
 * Every hook must now be above the early returns, so the count is constant.
 */
describe('EmployeeDetailPage — hook ordering', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRoutes()
  })

  it('survives the loading → loaded transition without a hook-count error', async () => {
    // Render while the query is in flight, then let it resolve, exactly like a
    // cold navigation from the employee list.
    const { getByText } = await wrap(<EmployeeDetailPage employeeId='emp-1' />)

    // The loading skeleton must render first (that is the branch that used to
    // return before the extra hooks).
    expect(document.body.textContent).not.toContain('Something went wrong')

    await vi.waitFor(
      () => {
        expect(mockGet.mock.calls.some(([u]: [string]) => u === '/employees/emp-1')).toBe(true)
      },
      { timeout: 2000, interval: 50 },
    )

    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('EMP-0001')
      },
      { timeout: 3000, interval: 50 },
    )

    // The loaded branch must render normally, with no React hook violation.
    expect(document.body.textContent).not.toMatch(/more hooks than during/i)
    await expect.element(getByText('EMP-0001')).toBeInTheDocument()
  })
})

/**
 * Part 3 — HR dates rendered one day early. The fixture stores joiningDate as
 * the UTC-midnight instant for Jan 15, so the Overview must show Jan 15 — never
 * the host-rolled-back Jan 14. This is the render half of the fix; the Net
 * Compensation figure is owned by a different change and is not asserted here.
 */
describe('EmployeeDetailPage — Overview dates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRoutes()
  })

  it('renders the joining date as its Dhaka calendar day', async () => {
    await wrap(<EmployeeDetailPage employeeId='emp-1' />)

    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('Jan 15, 2024')
      },
      { timeout: 3000, interval: 50 },
    )

    expect(document.body.textContent).not.toContain('Jan 14, 2024')
  })
})

/**
 * Part 4 — the header read "Net Compensation 100,000,000 ৳" for a ৳10,000 salary.
 * The API serializes Prisma Decimals as strings, so the old component added the
 * raw fields and JS concatenated them ('10000' + 0 + 0 + 0 → '100000000').
 */
describe('EmployeeDetailPage — Net Compensation', () => {
  // Exactly what the API returns for a 10,000 basic / everything-else-0 structure.
  const STRUCTURE = {
    id: 'ss-1',
    employeeId: 'emp-1',
    basicSalary: '10000',
    houseAllowance: '0',
    medicalAllowance: '0',
    transportAllowance: '0',
    otherAllowance: '0',
    taxDeduction: '0',
    insuranceDeduction: '0',
    otherDeduction: '0',
    totalEarnings: '10000',
    totalDeductions: '0',
    netSalary: '10000',
    effectiveFrom: '2026-10-22T00:00:00.000Z',
    effectiveTo: null,
    isActive: true,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockRoutes(STRUCTURE)
  })

  it('shows the real net compensation, not the concatenated figure', async () => {
    await wrap(<EmployeeDetailPage employeeId='emp-1' />)

    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('Net Compensation')
      },
      { timeout: 3000, interval: 50 },
    )

    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('10,000 ৳')
      },
      { timeout: 3000, interval: 50 },
    )

    expect(document.body.textContent).not.toContain('100,000,000')
  })
})

/**
 * Linked login access: the hero shows the profileStatus badge, and the
 * employment edit enforces the same rules as the full edit dialog — terminal
 * statuses need an exit date, and removing login access needs an explicit
 * confirmation before anything is sent.
 */
describe('EmployeeDetailPage — linked access & status changes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRoutes()
    mockPut.mockResolvedValue({ data: EMPLOYEE })
  })

  async function openEmploymentEdit() {
    const { getByRole, getByText } = await wrap(<EmployeeDetailPage employeeId='emp-1' />)
    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('EMP-0001')
      },
      { timeout: 3000, interval: 50 },
    )
    // Radix tabs activate on pointer events, not a bare DOM .click().
    await userEvent.click(getByRole('tab', { name: 'Employment' }))
    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('Edit Employment')
      },
      { timeout: 2000, interval: 50 },
    )
    await userEvent.click(getByRole('button', { name: /Edit Employment/ }))
    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('Linked login:')
      },
      { timeout: 2000, interval: 50 },
    )
    return { getByRole, getByText }
  }

  async function pickStatus(label: string) {
    const trigger = Array.from(document.querySelectorAll('[role="combobox"]')).find(
      (c) => c.textContent?.trim() === 'Active',
    )
    expect(trigger).toBeDefined()
    trigger!.click()
    await vi.waitFor(
      () => {
        const option = Array.from(document.querySelectorAll('[role="option"]')).find(
          (o) => o.textContent === label,
        )
        expect(option).toBeDefined()
      },
      { timeout: 2000, interval: 50 },
    )
    Array.from(document.querySelectorAll('[role="option"]'))
      .find((o) => o.textContent === label)!
      .click()
  }

  function clickSave() {
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Save Changes')!
      .click()
  }

  it('shows the Access active badge and a Terminate action', async () => {
    const { getByText } = await wrap(<EmployeeDetailPage employeeId='emp-1' />)
    await expect.element(getByText('Access active')).toBeInTheDocument()
    await expect.element(getByText('Terminate')).toBeInTheDocument()
  })

  it('blocks a terminal save without an exit date and sends nothing', async () => {
    await openEmploymentEdit()
    await pickStatus('Terminated')

    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('removes this employee')
        expect(document.body.textContent).toContain('history is preserved')
      },
      { timeout: 2000, interval: 50 },
    )

    clickSave()

    await vi.waitFor(
      () => {
        expect(toast.error).toHaveBeenCalledWith(
          'Exit date is required when status is Terminated or Resigned',
        )
      },
      { timeout: 2000, interval: 50 },
    )
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('requires explicit confirmation before removing login access', async () => {
    await openEmploymentEdit()
    await pickStatus('Inactive')

    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('login access immediately')
      },
      { timeout: 2000, interval: 50 },
    )

    clickSave()

    await vi.waitFor(
      () => {
        expect(document.body.textContent).toContain('Confirm: save and remove login access now?')
      },
      { timeout: 2000, interval: 50 },
    )
    expect(mockPut).not.toHaveBeenCalled()

    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent?.includes('Confirm — remove access & save'))!
      .click()

    await vi.waitFor(
      () => {
        expect(mockPut).toHaveBeenCalledWith(
          '/employees/emp-1',
          expect.objectContaining({ status: 'inactive' }),
        )
      },
      { timeout: 2000, interval: 50 },
    )
  })
})