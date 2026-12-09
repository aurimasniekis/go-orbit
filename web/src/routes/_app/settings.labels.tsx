import { createFileRoute } from '@tanstack/react-router'
import { LabelsPage } from '@/features/labels/LabelsPage'

export const Route = createFileRoute('/_app/settings/labels')({ component: LabelsPage })
