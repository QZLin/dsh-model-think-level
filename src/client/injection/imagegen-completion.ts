export interface ImagegenCandidate {
  readonly label: string
  readonly insertText: string
  readonly kind: 'model' | 'param'
  readonly hint?: string
}

export interface CompletionModel {
  readonly id: string
  readonly label: string
  readonly isDefault: boolean
}

function fuzzyMatch(haystack: string, needle: string): boolean {
  const lower = haystack.toLowerCase()
  const query = needle.toLowerCase()
  return query.length === 0 || lower.includes(query)
}

export function imagegenCandidates(
  text: string,
  models: readonly CompletionModel[],
): readonly ImagegenCandidate[] {
  // Trim ONE leading space the menu usually leaves after the command word.
  const rest = text.replace(/^\s+/, '')
  if (rest.length === 0) {
    return models.map(model => ({
      label: model.isDefault ? `${model.label}（默认）` : model.label,
      insertText: model.id,
      kind: 'model',
      hint: model.id,
    }))
  }
  // Only the FIRST token is completable: after whitespace separates it from
  // the rest, the user is writing the prompt.
  const split = rest.match(/^(\S+)(\s+[\s\S]*)?$/)
  if (split === null) return []
  const token = split[1]!
  const matched = models.filter(model => fuzzyMatch(model.id, token) || fuzzyMatch(model.label, token))
  return matched.map(model => ({
    label: model.isDefault ? `${model.label}（默认）` : model.label,
    insertText: model.id,
    kind: 'model',
    hint: model.id,
  }))
}

/**
 * The `/生图` word itself, as the top-level slash completion shows it (the menu that lists
 * commands). Kept beside the candidates so the command's display and its completion can never
 * drift apart.
 */
export function imagegenCommandCandidate(): ImagegenCandidate {
  return { label: '生图', insertText: '生图 ', kind: 'param', hint: '用生图模型生成图片' }
}
