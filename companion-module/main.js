// Moduł Companion: "Światła kościół"
// Łączy się z programem świateł (http://<adres>:3300), odbiera stan na żywo i daje gotowe przyciski (presety).

import { InstanceBase, runEntrypoint, InstanceStatus, combineRgb } from '@companion-module/base'

const MAX_SLOTS = 16
const C = {
	white: combineRgb(255, 255, 255),
	black: combineRgb(0, 0, 0),
	dark: combineRgb(28, 30, 36),
	green: combineRgb(40, 170, 70),
	red: combineRgb(200, 50, 45),
	darkRed: combineRgb(70, 22, 20),
	gold: combineRgb(120, 95, 30),
}
const hexToRgb = (h) => {
	const m = /^#?([0-9a-f]{6})$/i.exec(h || '')
	if (!m) return C.dark
	const n = parseInt(m[1], 16)
	return combineRgb((n >> 16) & 255, (n >> 8) & 255, n & 255)
}
const dim = (h) => {
	const m = /^#?([0-9a-f]{6})$/i.exec(h || '')
	if (!m) return C.dark
	const n = parseInt(m[1], 16)
	return combineRgb(Math.round(((n >> 16) & 255) * 0.35), Math.round(((n >> 8) & 255) * 0.35), Math.round((n & 255) * 0.35))
}

class SwiatlaInstance extends InstanceBase {
	async init(config) {
		this.config = config
		this.state = null
		this.defsKey = ''
		this.updateDefinitions()
		this.connect()
	}

	async destroy() {
		this.stop()
	}

	async configUpdated(config) {
		this.config = config
		this.stop()
		this.connect()
	}

	getConfigFields() {
		return [
			{
				type: 'static-text',
				id: 'info',
				width: 12,
				label: 'Program świateł',
				value: 'Adres komputera, na którym działa program świateł. Jeśli to ten sam komputer co Companion — wpisz 127.0.0.1.',
			},
			{ type: 'textinput', id: 'host', label: 'Adres komputera', width: 8, default: '127.0.0.1' },
			{ type: 'number', id: 'port', label: 'Port', width: 4, default: 3300, min: 1, max: 65535 },
		]
	}

	base() {
		return `http://${(this.config.host || '127.0.0.1').trim()}:${this.config.port || 3300}`
	}

	// ---------------- połączenie na żywo (SSE) ----------------
	stop() {
		this.stopped = true
		clearTimeout(this.retryTimer)
		clearInterval(this.watchdog)
		if (this.abort) this.abort.abort()
	}

	connect() {
		this.stopped = false
		this.updateStatus(InstanceStatus.Connecting)
		this.lastMsg = Date.now()
		clearInterval(this.watchdog)
		this.watchdog = setInterval(() => {
			if (Date.now() - this.lastMsg > 15000 && this.abort) this.abort.abort()
		}, 5000)
		this.runStream()
	}

	async runStream() {
		this.abort = new AbortController()
		try {
			const res = await fetch(this.base() + '/api/stream?client=companion', { signal: this.abort.signal })
			if (!res.ok || !res.body) throw new Error('HTTP ' + res.status)
			const dec = new TextDecoder()
			let buf = ''
			for await (const chunk of res.body) {
				buf += dec.decode(chunk, { stream: true })
				let i
				while ((i = buf.indexOf('\n\n')) >= 0) {
					const block = buf.slice(0, i)
					buf = buf.slice(i + 2)
					const data = block
						.split('\n')
						.filter((l) => l.startsWith('data:'))
						.map((l) => l.slice(5).trim())
						.join('')
					if (data) {
						this.lastMsg = Date.now()
						try {
							this.onState(JSON.parse(data))
						} catch (e) {
							this.log('debug', 'Zły stan: ' + e.message)
						}
					}
				}
			}
			throw new Error('Połączenie zamknięte')
		} catch (e) {
			if (this.stopped) return
			this.updateStatus(InstanceStatus.ConnectionFailure, 'Brak połączenia z programem świateł')
			this.retryTimer = setTimeout(() => this.runStream(), 3000)
		}
	}

	onState(st) {
		const first = !this.state
		this.state = st
		if (first) this.log('info', 'Połączono z programem świateł ' + st.version)
		this.updateStatus(InstanceStatus.Ok, st.dmx && !st.dmx.connected ? 'Program działa, ale lampy (USB) są odłączone' : undefined)
		// definicje (listy scen/wydarzeń) zmieniają się rzadko — odśwież tylko gdy trzeba
		const key = JSON.stringify([st.scenes.map((s) => [s.id, s.name]), (st.allScenes || []).map((s) => [s.id, s.name, s.eventId]), st.event.events])
		if (key !== this.defsKey) {
			this.defsKey = key
			this.updateDefinitions()
		}
		this.updateVars()
		this.checkFeedbacks()
	}

	scenes() {
		return (this.state && this.state.scenes) || []
	}
	allScenes() {
		return (this.state && this.state.allScenes) || []
	}
	events() {
		return (this.state && this.state.event && this.state.event.events) || []
	}

	// ---------------- wysyłanie poleceń ----------------
	async call(path, body) {
		try {
			const res = await fetch(this.base() + path, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body || {}),
				signal: AbortSignal.timeout(3000),
			})
			if (!res.ok) this.log('warn', `${path}: ${res.status} ${await res.text()}`)
		} catch (e) {
			this.log('error', `Nie udało się wysłać ${path}: ${e.message}`)
		}
	}

	// ---------------- zmienne ----------------
	updateVars() {
		const st = this.state
		const v = {}
		for (let i = 1; i <= MAX_SLOTS; i++) v['scene_' + i] = (st.scenes[i - 1] && st.scenes[i - 1].name) || ''
		const act = st.scenes.find((s) => s.id === st.player.activeSceneId)
		v.scene_active = st.player.activeSceneName || ''
		v.scene_active_slot = act ? act.slot : 0
		v.event = st.event.activeEventName || 'Bez wydarzenia'
		v.event_mode = st.event.mode === 'manual' ? 'ręcznie' : 'auto'
		v.master = Math.round(st.player.master)
		v.lamps = st.dmx && st.dmx.connected ? 'OK' : 'BRAK'
		v.bpm = st.player.bpm ? Math.round(st.player.bpm) : 0
		v.house = st.player.house ? st.player.house.level + '%' : '—'
		this.setVariableValues(v)
	}

	// ---------------- akcje / feedbacki / presety ----------------
	updateDefinitions() {
		const scenes = this.scenes()
		const events = this.events()
		const all = this.allScenes()
		const sceneChoices = all.length
			? all.map((s) => ({ id: s.id, label: `${s.eventName} › ${s.name}` }))
			: scenes.length
				? scenes.map((s) => ({ id: s.id, label: `${s.slot}. ${s.name}` }))
				: [{ id: '', label: '(brak scen)' }]
		const eventChoices = [{ id: 'auto', label: 'Automatycznie (harmonogram)' }, ...events.map((e) => ({ id: e.id, label: e.name }))]

		// zmienne
		const vars = []
		for (let i = 1; i <= MAX_SLOTS; i++) vars.push({ variableId: 'scene_' + i, name: `Scena ${i} — nazwa` })
		vars.push(
			{ variableId: 'scene_active', name: 'Włączona scena — nazwa' },
			{ variableId: 'scene_active_slot', name: 'Włączona scena — numer' },
			{ variableId: 'event', name: 'Bieżące wydarzenie' },
			{ variableId: 'event_mode', name: 'Tryb wydarzenia (auto/ręcznie)' },
			{ variableId: 'master', name: 'Jasność wszystkiego (%)' },
			{ variableId: 'lamps', name: 'Połączenie z lampami (OK/BRAK)' },
			{ variableId: 'bpm', name: 'Rytm (BPM, 0 = wyłączony)' },
			{ variableId: 'house', name: 'Światło na sali (%)' },
		)
		this.setVariableDefinitions(vars)

		// akcje
		this.setActionDefinitions({
			scene_slot: {
				name: 'Scena: włącz nr (zmienia się z wydarzeniem)',
				description: 'Numer sceny w bieżącym wydarzeniu (jak na liście w panelu)',
				options: [{ type: 'number', id: 'slot', label: 'Numer sceny', default: 1, min: 1, max: MAX_SLOTS }],
				callback: async (a) => {
					await this.call('/api/slot/' + a.options.slot)
				},
			},
			scene_pick: {
				name: 'Scena: włącz po nazwie',
				options: [{ type: 'dropdown', id: 'scene', label: 'Scena', choices: sceneChoices, default: sceneChoices[0].id }],
				callback: async (a) => {
					if (a.options.scene) await this.call('/api/scene', { id: a.options.scene })
				},
			},
			off: {
				name: 'Wszystko OFF',
				options: [{ type: 'number', id: 'fade', label: 'Wygaszanie (sekundy, 0 = od razu)', default: 0, min: 0, max: 60 }],
				callback: async (a) => {
					await this.call('/api/off?fade=' + Math.round((a.options.fade || 0) * 1000))
				},
			},
			master: {
				name: 'Jasność wszystkiego',
				options: [
					{
						type: 'dropdown',
						id: 'mode',
						label: 'Co zrobić',
						default: 'up',
						choices: [
							{ id: 'up', label: 'Jaśniej (+10%)' },
							{ id: 'down', label: 'Ciemniej (−10%)' },
							{ id: 'set', label: 'Ustaw na wartość' },
						],
					},
					{ type: 'number', id: 'value', label: 'Wartość (%)', default: 100, min: 0, max: 100, isVisible: (o) => o.mode === 'set' },
				],
				callback: async (a) => {
					await this.call('/api/master/' + (a.options.mode === 'set' ? Math.round(a.options.value) : a.options.mode))
				},
			},
			house: {
				name: 'Światło na sali: jaśniej / ciemniej / ustaw / jak w scenie',
				options: [
					{ type: 'dropdown', id: 'op', label: 'Co zrobić', default: 'up', choices: [
						{ id: 'up', label: 'Jaśniej (+10%)' }, { id: 'down', label: 'Ciemniej (−10%)' },
						{ id: 'set', label: 'Ustaw na…' }, { id: 'scene', label: 'Jak w scenie' } ] },
					{ type: 'number', id: 'value', label: 'Poziom % (dla „Ustaw na…”)', default: 100, min: 0, max: 100, isVisible: (o) => o.op === 'set' },
				],
				callback: async (a) => {
					const op = a.options.op
					await this.call('/api/house/' + (op === 'set' ? Math.round(a.options.value || 0) : op))
				},
			},
			tap: {
				name: 'Rytm: TAP (stukaj w rytm muzyki)',
				description: 'Stuknij kilka razy w rytm — efekty „w rytm muzyki” dopasują tempo',
				options: [],
				callback: async () => {
					await this.call('/api/tap')
				},
			},
			bpm: {
				name: 'Rytm: ustaw BPM / wyłącz',
				options: [{ type: 'number', id: 'bpm', label: 'BPM (0 = wyłącz rytm)', default: 0, min: 0, max: 240 }],
				callback: async (a) => {
					await this.call('/api/bpm/' + Math.round(a.options.bpm || 0))
				},
			},
			event: {
				name: 'Wydarzenie: przełącz',
				options: [{ type: 'dropdown', id: 'event', label: 'Wydarzenie', choices: eventChoices, default: 'auto' }],
				callback: async (a) => {
					await this.call('/api/event', { id: a.options.event })
				},
			},
		})

		// feedbacki
		const st = () => this.state
		this.setFeedbackDefinitions({
			scene_on: {
				type: 'boolean',
				name: 'Scena: świeci (nr)',
				description: 'Podświetl, gdy scena o tym numerze jest włączona',
				defaultStyle: { bgcolor: C.green, color: C.white },
				options: [{ type: 'number', id: 'slot', label: 'Numer sceny', default: 1, min: 1, max: MAX_SLOTS }],
				callback: (f) => {
					const s = st()
					if (!s) return false
					const sc = s.scenes[f.options.slot - 1]
					return !!sc && sc.id === s.player.activeSceneId
				},
			},
			scene_on_pick: {
				type: 'boolean',
				name: 'Scena: świeci (po nazwie)',
				defaultStyle: { bgcolor: C.green, color: C.white },
				options: [{ type: 'dropdown', id: 'scene', label: 'Scena', choices: sceneChoices, default: sceneChoices[0].id }],
				callback: (f) => !!st() && st().player.activeSceneId === f.options.scene,
			},
			event_on: {
				type: 'boolean',
				name: 'Wydarzenie: aktywne',
				defaultStyle: { bgcolor: C.green, color: C.white },
				options: [{ type: 'dropdown', id: 'event', label: 'Wydarzenie', choices: eventChoices, default: 'auto' }],
				callback: (f) => {
					const s = st()
					if (!s) return false
					if (f.options.event === 'auto') return s.event.mode === 'auto'
					return s.event.activeEventId === f.options.event
				},
			},
			lamps_off: {
				type: 'boolean',
				name: 'Ostrzeżenie: lampy odłączone',
				defaultStyle: { bgcolor: C.red, color: C.white },
				options: [],
				callback: () => !!st() && !(st().dmx && st().dmx.connected),
			},
		})

		// presety — gotowe przyciski do przeciągnięcia
		const L = this.label
		const presets = {}
		for (let i = 1; i <= 12; i++) {
			presets['scene_' + i] = {
				type: 'button',
				category: 'Sceny wg numeru (zmieniają się z wydarzeniem)',
				name: `Scena ${i}`,
				style: { text: `$(${L}:scene_${i})`, size: 'auto', color: C.white, bgcolor: C.dark },
				previewStyle: { text: `Scena ${i}`, size: 'auto', color: C.white, bgcolor: C.dark },
				steps: [{ down: [{ actionId: 'scene_slot', options: { slot: i } }], up: [] }],
				feedbacks: [{ feedbackId: 'scene_on', options: { slot: i }, style: { bgcolor: C.green, color: C.white } }],
			}
		}
		all.forEach((sc, i) => {
			presets['named_' + i] = {
				type: 'button',
				category: 'Sceny: ' + sc.eventName,
				name: sc.name,
				style: { text: sc.name, size: 'auto', color: C.white, bgcolor: sc.eventColor ? dim(sc.eventColor) : C.dark },
				steps: [{ down: [{ actionId: 'scene_pick', options: { scene: sc.id } }], up: [] }],
				feedbacks: [{ feedbackId: 'scene_on_pick', options: { scene: sc.id }, style: { bgcolor: C.green, color: C.white } }],
			}
		})
		presets.off = {
			type: 'button',
			category: 'Sterowanie',
			name: 'Wszystko OFF',
			style: { text: 'WSZYSTKO\\nOFF', size: '18', color: C.white, bgcolor: C.red },
			steps: [{ down: [{ actionId: 'off', options: { fade: 0 } }], up: [] }],
			feedbacks: [],
		}
		presets.fade = {
			type: 'button',
			category: 'Sterowanie',
			name: 'Wygaś płynnie (3 s)',
			style: { text: 'Wygaś\\npłynnie', size: '18', color: C.white, bgcolor: C.darkRed },
			steps: [{ down: [{ actionId: 'off', options: { fade: 3 } }], up: [] }],
			feedbacks: [],
		}
		presets.up = {
			type: 'button',
			category: 'Sterowanie',
			name: 'Jaśniej',
			style: { text: `Jaśniej\\n$(${L}:master)%`, size: '18', color: C.white, bgcolor: C.gold },
			steps: [{ down: [{ actionId: 'master', options: { mode: 'up', value: 100 } }], up: [] }],
			feedbacks: [],
		}
		presets.down = {
			type: 'button',
			category: 'Sterowanie',
			name: 'Ciemniej',
			style: { text: `Ciemniej\\n$(${L}:master)%`, size: '18', color: C.white, bgcolor: C.gold },
			steps: [{ down: [{ actionId: 'master', options: { mode: 'down', value: 100 } }], up: [] }],
			feedbacks: [],
		}
		presets.full = {
			type: 'button',
			category: 'Sterowanie',
			name: 'Jasność 100%',
			style: { text: 'Jasność\\n100%', size: '18', color: C.white, bgcolor: C.gold },
			steps: [{ down: [{ actionId: 'master', options: { mode: 'set', value: 100 } }], up: [] }],
			feedbacks: [],
		}
		presets.tap = {
			type: 'button',
			category: 'Rytm',
			name: 'TAP — stukaj w rytm',
			style: { text: `TAP\n$(${L}:bpm) BPM`, size: '18', color: C.white, bgcolor: 0x3a2a63 },
			steps: [{ down: [{ actionId: 'tap', options: {} }], up: [] }],
			feedbacks: [],
		}
		const L2 = L
		for (const [id, name, op, value] of [['house_up', 'Sala ☀+', 'up'], ['house_down', 'Sala ☀−', 'down'], ['house_full', 'Sala 100%', 'set', 100], ['house_off', 'Sala 0%', 'set', 0]]) {
			presets[id] = {
				type: 'button',
				category: 'Światło na sali',
				name,
				style: { text: `${name}\n$(${L2}:house)`, size: '14', color: C.white, bgcolor: C.gold },
				steps: [{ down: [{ actionId: 'house', options: { op, value: value ?? 100 } }], up: [] }],
				feedbacks: [],
			}
		}
		presets.bpm_off = {
			type: 'button',
			category: 'Rytm',
			name: 'Wyłącz rytm',
			style: { text: 'Rytm\nOFF', size: '18', color: C.white, bgcolor: C.black },
			steps: [{ down: [{ actionId: 'bpm', options: { bpm: 0 } }], up: [] }],
			feedbacks: [],
		}
		presets.status = {
			type: 'button',
			category: 'Sterowanie',
			name: 'Bieżące wydarzenie i scena',
			style: { text: `$(${L}:event)\\n$(${L}:scene_active)`, size: '14', color: C.white, bgcolor: C.black },
			steps: [{ down: [], up: [] }],
			feedbacks: [{ feedbackId: 'lamps_off', options: {}, style: { bgcolor: C.red, color: C.white, text: 'LAMPY\\nODŁĄCZONE' } }],
		}
		presets.ev_auto = {
			type: 'button',
			category: 'Wydarzenia',
			name: 'Automatycznie',
			style: { text: 'Auto\\n$(' + L + ':event)', size: '14', color: C.white, bgcolor: C.dark },
			steps: [{ down: [{ actionId: 'event', options: { event: 'auto' } }], up: [] }],
			feedbacks: [{ feedbackId: 'event_on', options: { event: 'auto' }, style: { bgcolor: C.green, color: C.white } }],
		}
		events.forEach((e, i) => {
			presets['ev_' + i] = {
				type: 'button',
				category: 'Wydarzenia',
				name: e.name,
				style: { text: e.name, size: 'auto', color: C.white, bgcolor: dim(e.color) },
				steps: [{ down: [{ actionId: 'event', options: { event: e.id } }], up: [] }],
				feedbacks: [{ feedbackId: 'event_on', options: { event: e.id }, style: { bgcolor: hexToRgb(e.color), color: C.white } }],
			}
		})
		this.setPresetDefinitions(presets)
	}
}

runEntrypoint(SwiatlaInstance, [])
