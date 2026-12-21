import assert from 'node:assert/strict'
import test from 'node:test'
import {bank, fingerprint} from './bank.mjs'
import {generate, publicItem} from './engine.mjs'
import {grade} from '../apps/api/src/questions.ts'
import catalog from './grade-one-math.json' with {type:'json'}

test('一年级上下册母题逐题判分，选项唯一且题面不重复', () => {
  const seen = new Set()
  assert.equal(Object.keys(catalog).length, 50)
  for (const [id, group] of Object.entries(catalog)) {
    assert.ok(group.refs.length && group.items.length >= 30, id)
    assert.equal(new Set(group.items.map(item => item.skill)).size, group.items.length, id)
    for (const item of group.items) {
      const key = fingerprint(item.stem)
      assert.ok(!seen.has(key), item.stem)
      seen.add(key)
      assert.ok(item.explanation && grade(item, item.answer), item.stem)
      if (item.options) {
        assert.equal(item.options.filter(value => grade(item, value)).length, 1, item.stem)
      } else {
        assert.match(item.answer, /^\d+$/, item.stem)
      }
      assert.ok(!('answer' in publicItem(item)))
      assert.ok(!('explanation' in publicItem(item)))
    }
  }
})

test('一年级完整题包按同步目标连续组五套六题', {skip:bank.kind !== 'primary'}, async () => {
  const lessons = bank.units.filter(u => u.grade === 1 && u.subject === '数学' && !u.extension)
  assert.equal(lessons.length, 50)
  for (const lesson of lessons) {
    const expected = catalog[lesson.id]
    assert.equal(lesson.title, expected.title)
    const keys = new Set(lesson.items.map(q => q.key))
    for (const item of expected.items) assert.ok(keys.has(fingerprint(item.stem)), lesson.id)
    const history = []
    for (let i = 0; i < 5; i++) {
      const questions = await generate({unit:lesson.id, sourceMode:'bank', scene:'sync', count:6}, history)
      assert.equal(questions.length, 6)
      assert.ok(questions.every(q => q.unit === lesson.id && !q.repeated))
      history.push(...questions)
    }
    assert.equal(new Set(history.map(q => q.key)).size, 30, lesson.id)
  }
})
