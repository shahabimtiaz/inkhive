/** The comb: hexagons that stand for people, and for how much of your writing is safely stored. */

const HEXAGON = 'M12 1.5 21.1 6.75v10.5L12 22.5 2.9 17.25V6.75Z'

export const Cell = ({ fill }: { fill: 'none' | 'half' | 'full' }) => (
  <svg className="cell" viewBox="0 0 24 24" aria-hidden="true" data-fill={fill}>
    {fill === 'full' && <path className="cell-ink" d={HEXAGON} />}
    {fill === 'half' && <path className="cell-ink" d="M2.9 12h18.2v5.25L12 22.5l-9.1-5.25Z" />}
    <path className="cell-wall" d={HEXAGON} />
  </svg>
)

export const Logo = () => (
  <span className="logo">
    <Cell fill="half" />
    Inkhive
  </span>
)

const RADIUS = 46
const WIDTH = RADIUS * Math.sqrt(3)

const corner = (x: number, y: number, index: number) => {
  const angle = (Math.PI / 3) * index - Math.PI / 2
  const size = RADIUS - 3
  return `${(x + size * Math.cos(angle)).toFixed(1)},${(y + size * Math.sin(angle)).toFixed(1)}`
}

const hexagon = (x: number, y: number) =>
  Array.from({ length: 6 }, (_, index) => corner(x, y, index)).join(' ')

/** Column, row and content of the cells somebody is working in. */
const BUSY: [number, number, string][] = [
  [2, 3, 'honey'],
  [3, 3, 'ink'],
  [2, 4, 'ink'],
  [3, 4, 'honey'],
  [4, 4, 'ink'],
  [3, 5, 'ink'],
  [5, 2, 'honey'],
]

export const Comb = () => (
  <svg className="comb" viewBox="0 0 560 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {Array.from({ length: 11 }, (_, row) =>
      Array.from({ length: 9 }, (_, column) => {
        const x = column * WIDTH - (row % 2 ? WIDTH / 2 : 0)
        const y = row * RADIUS * 1.5 - 20
        const kind = BUSY.find(([c, r]) => c === column && r === row)?.[2]
        return <polygon key={`${column}:${row}`} points={hexagon(x, y)} data-kind={kind} />
      }),
    )}
  </svg>
)
