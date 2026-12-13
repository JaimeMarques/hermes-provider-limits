import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const ROOT = new URL('../', import.meta.url)

async function loadPlugin() {
  const source = await fs.readFile(new URL('desktop/plugin.js', ROOT), 'utf8')
  const context = vm.createContext({ console, URL, URLSearchParams, Intl, Date, Math, Map, Set, Number, String, Object, Array, Promise, Error, RegExp, JSON, encodeURIComponent, setTimeout, clearTimeout })
  const module = new vm.SourceTextModule(source, { context })
  const synthetic = (id, values) => new vm.SyntheticModule(Object.keys(values), function () {
    for (const [name, value] of Object.entries(values)) this.setExport(name, value)
  }, { context, identifier: id })
  const noop = () => null
  const atom = initial => {
    let value = initial
    return { get: () => value, set: next => { value = next } }
  }
  await module.link(specifier => {
    if (specifier === 'react/jsx-runtime') return synthetic(specifier, { jsx: noop, jsxs: noop })
    if (specifier === 'react') return synthetic(specifier, { useState: noop, useEffect: noop, useMemo: fn => fn() })
    const names = source.match(/import\s*\{([^}]+)\}\s*from\s*'@hermes\/plugin-sdk'/)?.[1]
      .split(',').map(part => part.trim()).filter(Boolean) || []
    return synthetic(specifier, Object.fromEntries(names.map(name => [name, name === 'atom' ? atom : noop])))
  })
  await module.evaluate()
  return module.namespace
}

const plain = value => JSON.parse(JSON.stringify(value))

test('missing, corrupt, or older-version preference storage falls back to default-on active-chat mode', async () => {
  const { parseStatusBarPreference, statusBarEnabledForScope } = await loadPlugin()
  for (const raw of [undefined, null, 'bad', [], { version: 1, scopes: { '["local","angel"]': { anthropic: false } } }]) {
    const parsed = parseStatusBarPreference(raw)
    assert.deepEqual(plain(parsed), { version: 2, scopes: {} })
    assert.equal(statusBarEnabledForScope(parsed, 'local', 'angel'), true)
  }
})

test('preference scopes isolate profiles and connections', async () => {
  const { parseStatusBarPreference, updateStatusBarPreference, statusBarEnabledForScope } = await loadPlugin()
  let prefs = parseStatusBarPreference()
  prefs = updateStatusBarPreference(prefs, 'local', 'angel', false)
  prefs = updateStatusBarPreference(prefs, 'remote', 'angel', true)

  assert.equal(statusBarEnabledForScope(prefs, 'local', 'angel'), false)
  assert.equal(statusBarEnabledForScope(prefs, 'local', 'phoenix'), true)
  assert.equal(statusBarEnabledForScope(prefs, 'remote', 'angel'), true)
})

test('parsing drops malformed scope entries and unknown keys while preserving valid siblings', async () => {
  const { parseStatusBarPreference, updateStatusBarPreference, statusBarEnabledForScope } = await loadPlugin()
  const angelKey = JSON.stringify(['local', 'angel'])
  const phoenixKey = JSON.stringify(['local', 'phoenix'])
  let prefs = parseStatusBarPreference({
    version: 2,
    scopes: {
      [angelKey]: { enabled: false, extra: 'drop' },
      [phoenixKey]: { enabled: 'not-a-boolean' }
    }
  })
  assert.equal(statusBarEnabledForScope(prefs, 'local', 'angel'), false)
  assert.equal(statusBarEnabledForScope(prefs, 'local', 'phoenix'), true)
  assert.equal(Object.hasOwn(prefs.scopes[angelKey], 'extra'), false)
  assert.equal(Object.hasOwn(prefs.scopes, phoenixKey), false)

  prefs = updateStatusBarPreference(prefs, 'local', 'phoenix', false)
  assert.equal(statusBarEnabledForScope(prefs, 'local', 'angel'), false)
  assert.equal(statusBarEnabledForScope(prefs, 'local', 'phoenix'), false)
})

test('presentation survives stored bytes, master changes and scoped legacy migration',async()=>{
  const m=await loadPlugin(), key=JSON.stringify(['local','p'])
  const defaults=m.gaugeSettings(null,'local','p')
  assert.deepEqual([defaults.mode,defaults.style,defaults.bars,defaults.rings],['active','bars','used','remaining'])
  const legacy={version:1,scopes:{[key]:{anthropic:true,zai:false}}}
  let saved=m.parseStatusBarPreference({version:2,scopes:{[key]:{enabled:false}}},legacy)
  assert.deepEqual(plain(m.gaugeSettings(saved,'local','p').selected),['anthropic'])
  assert.equal(m.statusBarEnabledForScope(saved,'local','p'),false)
  m.statusBarPreferenceAtom.set(saved)
  m.setGaugeSettings('local','p',{mode:'selected',style:'rings',rings:'used',bars:'remaining',selected:['zai','anthropic']})
  m.setStatusBarPreference('local','p',true)
  saved=m.parseStatusBarPreference(plain(m.statusBarPreferenceAtom.get()))
  const prefs=m.gaugeSettings(saved,'local','p')
  assert.deepEqual([prefs.mode,prefs.style,prefs.bars,prefs.rings],['selected','rings','remaining','used'])
  assert.deepEqual(plain(prefs.selected),['zai','anthropic'])
  assert.deepEqual(plain(m.gaugeSettings(saved,'remote','p')),plain(defaults))
})

test('popup preference defaults to Ledger, validates input and stays independent of gauge style and scope',async()=>{
  const m=await loadPlugin()
  const prefs=(connection='local',profile='p')=>m.gaugeSettings(m.parseStatusBarPreference(plain(m.statusBarPreferenceAtom.get())),connection,profile)
  assert.equal(prefs().popup,'ledger')
  for(const popup of ['orbit','rails','ledger']){
    m.setGaugeSettings('local','p',{popup})
    m.setGaugeSettings('local','p',{style:'rings',rings:'used'})
    assert.equal(prefs().popup,popup)
    assert.equal(prefs('local','other').popup,'ledger')
    assert.equal(prefs('remote').popup,'ledger')
  }
  m.setGaugeSettings('local','p',{popup:'bad'})
  assert.equal(prefs().popup,'ledger')
})
