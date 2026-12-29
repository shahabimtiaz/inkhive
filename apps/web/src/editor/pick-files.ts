const pickFiles = (accept: string, multiple: boolean): Promise<File[]> =>
  new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.addEventListener('change', () => resolve([...(input.files ?? [])]))
    input.addEventListener('cancel', () => resolve([]))
    input.click()
  })

export const pickImages = () =>
  pickFiles('image/png,image/jpeg,image/gif,image/webp,image/avif', true)

export const pickMarkdown = async (): Promise<File | undefined> =>
  (await pickFiles('.md,.markdown,text/markdown,text/plain', false))[0]
