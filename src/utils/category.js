// Sugere o tipo de despesa a partir do nome/descrição.
// Por enquanto só reconhece Transporte (combustível e aplicativos de corrida).
const RULES = [
  {
    category: 'Transporte',
    patterns: [
      /\bgasolina\b/, /\betanol\b/, /\balcool\b/, /\bdiesel\b/, /\bcombustivel\b/,
      /\bposto\b/, /\bauto ?posto\b/, /\bshell\b/, /\bipiranga\b/, /\bpetrobras\b/, /\bbr mania\b/,
      /\buber/, /[\s*]99 ?ride\b/, /(^|\s)99 ?(\*|app\b|pop\b|taxi\b|tecnologia\b)/, /^99$/, /\bcabify\b/, /\bestacionamento\b/, /\bpedagio\b/,
    ],
  },
]

const normalize = (text) => String(text || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()

export function suggestCategory(text) {
  const t = normalize(text)
  if (!t.trim()) return null
  for (const rule of RULES) {
    if (rule.patterns.some((re) => re.test(t))) return rule.category
  }
  return null
}
