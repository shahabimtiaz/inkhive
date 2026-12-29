export const downloadFile = (name: string, type: string, content: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // Some browsers start the download only after this task.
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

export const fileName = (title: string, extension: string) => {
  const base = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .trim()
    .slice(0, 100)
  return `${base || 'Untitled'}.${extension}`
}
