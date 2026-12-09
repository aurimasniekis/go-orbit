import { Store, useSelector } from '@tanstack/react-store'

/**
 * The command palette lives outside the People page. "New bot" there navigates
 * to /people and raises this request; the page opens its sheet and clears it.
 */
const store = new Store({ requested: false })

export const requestNewBot = () => store.setState(() => ({ requested: true }))
export const clearNewBotRequest = () => store.setState(() => ({ requested: false }))
export const useNewBotRequested = () => useSelector(store, (s) => s.requested)
