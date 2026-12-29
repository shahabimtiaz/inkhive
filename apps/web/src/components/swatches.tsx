import { Ban } from 'lucide-react'

export type ColorChoice = readonly [value: string, name: string]

export const TEXT_COLORS: ColorChoice[] = [
  ['#6b7280', 'Grey'],
  ['#c0392b', 'Red'],
  ['#b45309', 'Amber'],
  ['#2e7d4f', 'Green'],
  ['#0f766e', 'Teal'],
  ['#2563a8', 'Blue'],
  ['#6d4fc2', 'Violet'],
  ['#b0327a', 'Pink'],
]

export const HIGHLIGHT_COLORS: ColorChoice[] = [
  ['#ffe08a', 'Honey'],
  ['#ffd0b5', 'Peach'],
  ['#ffc9d6', 'Rose'],
  ['#e2d2ff', 'Lilac'],
  ['#c7ddff', 'Sky'],
  ['#bdeae4', 'Mint'],
  ['#d3efb3', 'Lime'],
  ['#e2e6ec', 'Grey'],
]

interface SwatchesProps {
  colors: ColorChoice[]
  current: string | null
  onPick: (color: string | null) => void
}

export const Swatches = ({ colors, current, onPick }: SwatchesProps) => (
  <div className="swatches">
    {colors.map(([value, name]) => (
      <button
        key={value}
        type="button"
        className="swatch"
        style={{ background: value }}
        aria-label={name}
        title={name}
        aria-pressed={value === current}
        data-testid={`swatch-${name.toLowerCase()}`}
        onClick={() => onPick(value)}
      />
    ))}
    <button type="button" className="swatch-none" data-testid="swatch-none" onClick={() => onPick(null)}>
      <Ban /> No color
    </button>
  </div>
)
