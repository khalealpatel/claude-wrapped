// validate.ts - checks a payload against activity.v1 before anything draws. Supports exactly
// the JSON Schema keywords the schema declares (its own description lists them); the schema
// itself is read from the claude-wrapped repository at run time, so there is one contract.

type Schema = Record<string, unknown> & { $defs?: Record<string, Schema> }

const isPlain = (o: unknown): o is Record<string, unknown> => typeof o === 'object' && o !== null && !Array.isArray(o)

function typeOk(t: string, x: unknown): boolean {
  switch (t) {
    case 'integer': return Number.isInteger(x)
    case 'number': return typeof x === 'number' && Number.isFinite(x)
    case 'null': return x === null
    case 'array': return Array.isArray(x)
    case 'object': return isPlain(x)
    default: return typeof x === t
  }
}

export function validate(schema: Schema, doc: unknown): string[] {
  const errors: string[] = []
  const walk = (s: Schema, x: unknown, p: string, out: string[]): void => {
    if (typeof s.$ref === 'string') {
      const target = schema.$defs?.[s.$ref.replace('#/$defs/', '')]
      if (!target) { out.push(`${p}: unknown $ref ${s.$ref}`); return }
      walk(target, x, p, out); return
    }
    if (Array.isArray(s.anyOf)) {
      if (!(s.anyOf as Schema[]).some(a => { const e: string[] = []; walk(a, x, p, e); return e.length === 0 })) out.push(`${p}: no anyOf branch matches`)
      return
    }
    if ('const' in s && x !== s.const) out.push(`${p}: expected ${JSON.stringify(s.const)}`)
    if (Array.isArray(s.enum) && !s.enum.includes(x)) out.push(`${p}: not in enum`)
    if (typeof s.type === 'string' && !typeOk(s.type, x)) { out.push(`${p}: expected ${s.type}`); return }
    if (typeof x === 'number') {
      if (typeof s.minimum === 'number' && x < s.minimum) out.push(`${p}: below minimum`)
      if (typeof s.maximum === 'number' && x > s.maximum) out.push(`${p}: above maximum`)
    }
    if (typeof x === 'string' && typeof s.pattern === 'string' && !new RegExp(s.pattern).test(x)) out.push(`${p}: pattern`)
    if (Array.isArray(x)) {
      if (typeof s.minItems === 'number' && x.length < s.minItems) out.push(`${p}: minItems`)
      if (typeof s.maxItems === 'number' && x.length > s.maxItems) out.push(`${p}: maxItems`)
      if (isPlain(s.items)) x.forEach((y, i) => walk(s.items as Schema, y, `${p}[${i}]`, out))
    }
    if (isPlain(x)) {
      for (const r of (s.required as string[] | undefined) ?? []) if (!(r in x)) out.push(`${p}: missing ${r}`)
      const props = isPlain(s.properties) ? (s.properties as Record<string, Schema>) : undefined
      for (const [k, y] of Object.entries(x)) {
        if (props && k in props) walk(props[k] as Schema, y, `${p}.${k}`, out)
        else if (s.additionalProperties === false) out.push(`${p}: unexpected ${k}`)
      }
    }
  }
  walk(schema, doc, '$', errors)
  return errors
}
