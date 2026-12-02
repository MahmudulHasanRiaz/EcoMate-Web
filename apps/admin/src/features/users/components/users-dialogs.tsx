import { UsersActionDialog } from './users-action-dialog'
import { UsersStatusDialog } from './users-status-dialog'
import { useUsers } from './users-provider'

export function UsersDialogs() {
  const { open, setOpen, currentRow, setCurrentRow } = useUsers()
  return (
    <>
      {currentRow && (
        <>
          <UsersActionDialog
            key={`user-edit-${currentRow.id}`}
            open={open === 'edit'}
            onOpenChange={() => {
              setOpen('edit')
              setTimeout(() => {
                setCurrentRow(null)
              }, 500)
            }}
            currentRow={currentRow}
          />

          {(open === 'deactivate' || open === 'reactivate') && (
            <UsersStatusDialog
              key={`user-${open}-${currentRow.id}`}
              open
              action={open}
              onOpenChange={(next) => {
                if (!next) {
                  setOpen(open)
                  setTimeout(() => {
                    setCurrentRow(null)
                  }, 500)
                }
              }}
              currentRow={currentRow}
            />
          )}
        </>
      )}
    </>
  )
}
