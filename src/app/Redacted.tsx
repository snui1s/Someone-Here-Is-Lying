/** The bar has the same length for every name. */
const Bar = () => <span className="redacted" role="img" aria-label="ชื่อถูกปิดไว้" />

/** Text with a bar wherever a name was left out. */
export function Redacted({ words }: { words: readonly (string | null)[] }) {
  return words.map((word, index) => (word === null ? <Bar key={index} /> : word))
}
