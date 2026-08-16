/**
 * Detachable DSH guard for oversized assistant provenance arrays.
 *
 * The plugin decorates the public session-persistence service. It does not
 * replace DSH's JSONL backend or modify the core agent loop.
 */

export const MAX_MESSAGE_PROVENANCE = 4096

function guardEvent(event) {
  if (
    event?.type !== 'assistant/message'
    || !Array.isArray(event.sourceEventSeqs)
    || event.sourceEventSeqs.length <= MAX_MESSAGE_PROVENANCE
  ) return event

  // assistant/message explicitly permits an empty source list. The message
  // payload and surface marker remain unchanged; only the unbounded index is
  // discarded.
  return { ...event, sourceEventSeqs: [] }
}

function guardEvents(events) {
  let changed = false
  const guarded = events.map(event => {
    const next = guardEvent(event)
    changed ||= next !== event
    return next
  })
  return changed ? guarded : events
}

function guardInspection(result) {
  if (result === undefined) return result
  return { ...result, events: guardEvents(result.events) }
}

export const name = 'dsh-provenance-guard'
export const inject = ['sessionPersistence']

export function apply(ctx) {
  const persistence = ctx.sessionPersistence
  const original = {
    append: persistence.append,
    appendBatch: persistence.appendBatch,
    load: persistence.load,
    inspect: persistence.inspect,
    readFrom: persistence.readFrom,
  }

  if (typeof original.append === 'function') {
    persistence.append = function guardedAppend(id, events) {
      return original.append.call(this, id, guardEvents(events))
    }
  }
  if (typeof original.appendBatch === 'function') {
    persistence.appendBatch = function guardedAppendBatch(meta, events, materialized) {
      return original.appendBatch.call(this, meta, guardEvents(events), materialized)
    }
  }
  if (typeof original.load === 'function') {
    persistence.load = async function guardedLoad(id) {
      return guardInspection(await original.load.call(this, id))
    }
  }
  if (typeof original.inspect === 'function') {
    persistence.inspect = async function guardedInspect(id, signal) {
      return guardInspection(await original.inspect.call(this, id, signal))
    }
  }
  if (typeof original.readFrom === 'function') {
    persistence.readFrom = async function guardedReadFrom(id, fromSeq, signal) {
      const result = await original.readFrom.call(this, id, fromSeq, signal)
      return { ...result, events: guardEvents(result.events) }
    }
  }

  // Cordis owns teardown. Removing the bundle restores the exact methods that
  // were present before activation and leaves no listener or timer behind.
  ctx.effect(() => () => {
    for (const [key, method] of Object.entries(original)) {
      if (method !== undefined) persistence[key] = method
    }
  })
}

export default { name, inject, apply }
