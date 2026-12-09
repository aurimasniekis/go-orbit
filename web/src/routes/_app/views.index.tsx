import { createFileRoute } from '@tanstack/react-router'
import { ViewsList } from '@/features/views/ViewsList'

export const Route = createFileRoute('/_app/views/')({
  staticData: { captureBar: true },
  component: ViewsList,
})
