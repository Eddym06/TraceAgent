const rows = new Map([[1, { id: 1, name: 'Ada' }], [2, { id: 2, name: 'Lin' }], [3, { id: 3, name: 'Kai' }]])
export const db = { get: id => rows.get(id), size: () => rows.size }
