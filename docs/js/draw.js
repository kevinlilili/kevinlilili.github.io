/**
 * 手绘烟花：画一个图案 → 保存 → 它就成了烟花类型里的一种。
 *
 * 画的时候记下每一笔的走向，再按弧长均匀取点，存成一张点表（最远的点离中心为 1）。
 * 发射时每颗星朝自己那个点的方向飞，炸开就是画出来的样子。
 * 图案存在 localStorage 里（cm_fireworks_shapes），最多 ${MAX_SHAPES} 个。
 *
 * 依赖 script.js 里的 customShellTypes、appNodes、updateConfig 等全局量。
 */
(function () {
	'use strict';

	const STORAGE_KEY = 'cm_fireworks_shapes';
	const MAX_SHAPES = 8;
	const MAX_POINTS = 150;
	const MAX_NAME_LENGTH = 8;
	const PREFIX = 'custom:';
	const SPACING = 0.08; // 相邻两颗星的间距，以图案半径为 1
	const DEFAULT_HINT = '一笔一笔画，烟花会沿着线条炸开';

	let shapes = []; // 已保存的图案：[{ id, name, points: [[x, y], ...] }]
	let strokes = []; // 正在画的笔画：[[[x, y], ...], ...]，坐标是画板边长的比例（0~1）
	let currentStroke = null;
	let isPlaying = false;
	let toastTimer = 0;
	let els = null;

	// ---------- 存取 ----------

	function isValidShape(shape) {
		return !!shape
			&& typeof shape.id === 'string' && typeof shape.name === 'string'
			&& Array.isArray(shape.points) && shape.points.length >= 2 && shape.points.length <= MAX_POINTS
			&& shape.points.every(p => Array.isArray(p) && p.length === 2 && isFinite(p[0]) && isFinite(p[1]));
	}

	function loadShapes() {
		try {
			const raw = localStorage.getItem(STORAGE_KEY);
			const list = raw ? JSON.parse(raw) : [];
			shapes = Array.isArray(list) ? list.filter(isValidShape).slice(0, MAX_SHAPES) : [];
		} catch (e) {
			// 存档损坏或 localStorage 不可用：当作没有图案
			shapes = [];
		}
	}

	// 返回是否存成功了（隐私模式下存不进去，图案只在本次访问有效）
	function saveShapes() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(shapes));
			return true;
		} catch (e) {
			return false;
		}
	}

	// ---------- 和引擎、菜单打交道 ----------

	function registerShape(shape) {
		customShellTypes[PREFIX + shape.id] = (size = 1) => ({
			shellSize: size,
			spreadSize: 300 + size * 110,
			starLife: 1500 + size * 160,
			starLifeVariation: 0.08,
			color: randomColor(),
			glitter: 'light',
			glitterColor: COLOR.White,
			shape: shape.points
		});
	}

	function addOption(shape) {
		const option = document.createElement('option');
		option.value = PREFIX + shape.id;
		option.textContent = shape.name;
		appNodes.shellType.appendChild(option);
	}

	function removeOption(id) {
		Array.from(appNodes.shellType.options).forEach(option => {
			if (option.value === PREFIX + id) option.remove();
		});
	}

	// ---------- 笔画 → 点表 ----------

	// 折线上离起点 d 处的点
	function pointAt(stroke, length, d) {
		if (stroke.length === 1 || length <= 0) return stroke[0];
		let walked = 0;
		for (let i = 1; i < stroke.length; i++) {
			const a = stroke[i - 1];
			const b = stroke[i];
			const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
			if (seg > 0 && walked + seg >= d) {
				const t = (d - walked) / seg;
				return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
			}
			walked += seg;
		}
		return stroke[stroke.length - 1];
	}

	// 每条笔画按弧长均匀取点，再以包围盒中心为原点、半个边长为单位归一化。画得太小返回 null。
	function strokesToPoints(list) {
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		let total = 0;
		const lengths = list.map(stroke => {
			let length = 0;
			stroke.forEach((p, i) => {
				minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
				minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
				if (i) length += Math.hypot(p[0] - stroke[i - 1][0], p[1] - stroke[i - 1][1]);
			});
			total += length;
			return length;
		});

		const half = Math.max(maxX - minX, maxY - minY) / 2;
		if (!(half >= 0.08) || !(total >= 0.3)) return null;

		const cx = (minX + maxX) / 2;
		const cy = (minY + maxY) / 2;
		const step = Math.max(SPACING * half, total / MAX_POINTS);
		const points = [];
		list.forEach((stroke, s) => {
			const count = Math.max(1, Math.round(lengths[s] / step));
			for (let k = 0; k < count; k++) {
				const p = pointAt(stroke, lengths[s], (k + 0.5) / count * lengths[s]);
				points.push([
					Math.round((p[0] - cx) / half * 1000) / 1000,
					Math.round((p[1] - cy) / half * 1000) / 1000
				]);
			}
		});
		return points.length >= 6 ? points : null;
	}

	// ---------- 画板 ----------

	function setupCanvas() {
		const rect = els.canvas.getBoundingClientRect();
		const dpr = Math.min(window.devicePixelRatio || 1, 3);
		const side = Math.max(1, Math.round(rect.width * dpr));
		els.canvas.width = side;
		els.canvas.height = side;
	}

	function drawStrokes(ctx, w, px) {
		ctx.save();
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		ctx.lineWidth = 3 * px;
		ctx.strokeStyle = '#ffcf7a';
		ctx.fillStyle = '#ffcf7a';
		ctx.shadowColor = 'rgba(255, 160, 50, 0.9)';
		ctx.shadowBlur = 8 * px;
		strokes.forEach(stroke => {
			if (stroke.length === 1) {
				ctx.beginPath();
				ctx.arc(stroke[0][0] * w, stroke[0][1] * w, 1.5 * px, 0, Math.PI * 2);
				ctx.fill();
				return;
			}
			ctx.beginPath();
			ctx.moveTo(stroke[0][0] * w, stroke[0][1] * w);
			for (let i = 1; i < stroke.length - 1; i++) {
				const mx = (stroke[i][0] + stroke[i + 1][0]) / 2 * w;
				const my = (stroke[i][1] + stroke[i + 1][1]) / 2 * w;
				ctx.quadraticCurveTo(stroke[i][0] * w, stroke[i][1] * w, mx, my);
			}
			const last = stroke[stroke.length - 1];
			ctx.lineTo(last[0] * w, last[1] * w);
			ctx.stroke();
		});
		ctx.restore();
	}

	function render() {
		const ctx = els.ctx;
		const w = els.canvas.width;
		const px = w / 300; // 画板按 300 像素设计，其他尺寸等比缩放
		ctx.clearRect(0, 0, w, w);

		if (!strokes.length) {
			ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
			ctx.font = Math.round(15 * px) + 'px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText('在这里画', w / 2, w / 2);
			return;
		}
		drawStrokes(ctx, w, px);
	}

	function positionOf(event) {
		const rect = els.canvas.getBoundingClientRect();
		return [
			Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
			Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
		];
	}

	function onPointerDown(event) {
		if (isPlaying || (event.pointerType === 'mouse' && event.button !== 0)) return;
		event.preventDefault();
		try { els.canvas.setPointerCapture(event.pointerId); } catch (e) { /* 合成事件没有可捕获的指针 */ }
		currentStroke = [positionOf(event)];
		strokes.push(currentStroke);
		render();
	}

	function onPointerMove(event) {
		if (!currentStroke) return;
		const coalesced = event.getCoalescedEvents ? event.getCoalescedEvents() : [];
		(coalesced.length ? coalesced : [event]).forEach(e => {
			const p = positionOf(e);
			const last = currentStroke[currentStroke.length - 1];
			// 隔一小段才记一个点，笔画不会攒下几千个点
			if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 0.006) currentStroke.push(p);
		});
		render();
	}

	function onPointerUp() {
		currentStroke = null;
	}

	function undo() {
		if (isPlaying) return;
		strokes.pop();
		render();
	}

	function clear() {
		if (isPlaying) return;
		strokes = [];
		currentStroke = null;
		render();
		setHint(DEFAULT_HINT);
	}

	// 预览用的亮色：在随机色里掺一点白，星星才像在发光
	function brightened(hex) {
		const tuple = COLOR_TUPLES[hex];
		if (!tuple) return hex;
		const mix = v => Math.round(v + (255 - v) * 0.45);
		return 'rgb(' + mix(tuple.r) + ', ' + mix(tuple.g) + ', ' + mix(tuple.b) + ')';
	}

	// 在画板里先放一遍：星星从中心朝各自的点散开
	function preview() {
		if (isPlaying) return;
		const points = strokesToPoints(strokes);
		if (!points) {
			setHint('先画几笔再预览', true);
			return;
		}

		const ctx = els.ctx;
		const w = els.canvas.width;
		const px = w / 300;
		const color = brightened(randomColor());
		const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
		const duration = reduceMotion ? 700 : 1600;
		const started = performance.now();
		isPlaying = true;

		const frame = now => {
			const t = Math.min(1, (now - started) / duration);
			// 先快后慢地涨开，后半段往下坠、变暗
			const grow = reduceMotion ? 1 : 1 - Math.pow(1 - Math.min(1, t / 0.45), 3);
			const fade = t < 0.5 ? 1 : 1 - (t - 0.5) / 0.5;
			const fall = reduceMotion ? 0 : t * t * 22 * px;

			ctx.clearRect(0, 0, w, w);
			ctx.save();
			ctx.globalAlpha = 0.16;
			drawStrokes(ctx, w, px);
			ctx.globalAlpha = fade;
			ctx.fillStyle = color;
			ctx.shadowColor = color;
			ctx.shadowBlur = 10 * px;
			points.forEach(p => {
				ctx.beginPath();
				ctx.arc(w / 2 + p[0] * w * 0.42 * grow, w / 2 + p[1] * w * 0.42 * grow + fall, 2.2 * px, 0, Math.PI * 2);
				ctx.fill();
			});
			ctx.restore();

			if (t < 1) requestAnimationFrame(frame);
			else {
				isPlaying = false;
				render();
			}
		};
		requestAnimationFrame(frame);
	}

	// ---------- 弹窗 ----------

	function setHint(text, isError) {
		els.hint.textContent = text;
		els.hint.classList.toggle('is-error', !!isError);
	}

	function open() {
		els.root.classList.remove('is-hidden');
		setupCanvas();
		render();
		renderList();
		setHint(DEFAULT_HINT);
	}

	function close() {
		currentStroke = null;
		els.root.classList.add('is-hidden');
	}

	function drawThumb(canvas, points) {
		const ctx = canvas.getContext('2d');
		const size = canvas.width;
		ctx.clearRect(0, 0, size, size);
		ctx.fillStyle = '#ffcf7a';
		const r = Math.max(1, size / 36);
		points.forEach(p => {
			ctx.beginPath();
			ctx.arc(size / 2 + p[0] * size * 0.42, size / 2 + p[1] * size * 0.42, r, 0, Math.PI * 2);
			ctx.fill();
		});
	}

	function renderList() {
		els.list.textContent = '';
		els.saved.hidden = shapes.length === 0;
		els.count.textContent = shapes.length + '/' + MAX_SHAPES;
		const current = shellNameSelector();

		shapes.forEach(shape => {
			const chip = document.createElement('div');
			chip.className = 'draw__chip' + (current === PREFIX + shape.id ? ' is-active' : '');

			const pick = document.createElement('button');
			pick.type = 'button';
			pick.className = 'draw__chip-pick';
			pick.title = '设为当前烟花';
			const thumb = document.createElement('canvas');
			const side = Math.round(28 * Math.min(window.devicePixelRatio || 1, 3));
			thumb.width = side;
			thumb.height = side;
			drawThumb(thumb, shape.points);
			const label = document.createElement('span');
			label.textContent = shape.name;
			pick.appendChild(thumb);
			pick.appendChild(label);
			pick.addEventListener('click', () => {
				updateConfig({ shell: PREFIX + shape.id });
				renderList();
			});

			const del = document.createElement('button');
			del.type = 'button';
			del.className = 'draw__chip-del';
			del.textContent = '×';
			del.setAttribute('aria-label', '删除「' + shape.name + '」');
			del.addEventListener('click', () => remove(shape.id));

			chip.appendChild(pick);
			chip.appendChild(del);
			els.list.appendChild(chip);
		});
	}

	function nextDefaultName() {
		for (let n = 1; n <= MAX_SHAPES + 1; n++) {
			const name = '手绘 ' + n;
			if (!shapes.some(shape => shape.name === name)) return name;
		}
		return '手绘';
	}

	function save() {
		const points = strokesToPoints(strokes);
		if (!points) {
			setHint('画大一点、完整一点再保存', true);
			return;
		}
		if (shapes.length >= MAX_SHAPES) {
			setHint('最多保存 ' + MAX_SHAPES + ' 个，先删掉一个旧的', true);
			return;
		}

		const name = (els.name.value || '').trim().slice(0, MAX_NAME_LENGTH) || nextDefaultName();
		const shape = { id: Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36), name, points };
		shapes.push(shape);
		const persisted = saveShapes();
		registerShape(shape);
		addOption(shape);
		updateConfig({ shell: PREFIX + shape.id });

		strokes = [];
		els.name.value = '';
		close();
		showToast(persisted ? '已添加「' + name + '」，点一下天空看看' : '已添加「' + name + '」（本次访问有效）');
	}

	function remove(id) {
		shapes = shapes.filter(shape => shape.id !== id);
		saveShapes();
		delete customShellTypes[PREFIX + id];
		removeOption(id);
		if (shellNameSelector() === PREFIX + id) updateConfig({ shell: 'Random' });
		renderList();
	}

	function showToast(text) {
		let toast = document.getElementById('toast');
		if (!toast) {
			toast = document.createElement('div');
			toast.id = 'toast';
			toast.className = 'toast';
			toast.setAttribute('role', 'status');
			document.body.appendChild(toast);
		}
		toast.textContent = text;
		toast.classList.add('is-visible');
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2800);
	}

	// ---------- 启动 ----------

	function init() {
		els = {
			root: document.getElementById('draw'),
			canvas: document.getElementById('drawCanvas'),
			hint: document.getElementById('drawHint'),
			name: document.getElementById('drawName'),
			saved: document.getElementById('drawSaved'),
			count: document.getElementById('drawCount'),
			list: document.getElementById('drawList')
		};
		if (!els.root || !els.canvas || !appNodes.drawShellBtn) return;
		els.ctx = els.canvas.getContext('2d');

		loadShapes();
		shapes.forEach(shape => {
			registerShape(shape);
			addOption(shape);
		});

		// 点卡片外面（遮罩）也关闭；画到一半误触了也不丢，关掉再打开还在
		els.root.addEventListener('click', event => {
			if (event.target === els.root) close();
		});
		els.canvas.addEventListener('pointerdown', onPointerDown);
		els.canvas.addEventListener('pointermove', onPointerMove);
		els.canvas.addEventListener('pointerup', onPointerUp);
		els.canvas.addEventListener('pointercancel', onPointerUp);
		document.getElementById('drawUndo').addEventListener('click', undo);
		document.getElementById('drawClear').addEventListener('click', clear);
		document.getElementById('drawPreview').addEventListener('click', preview);
		document.getElementById('drawSave').addEventListener('click', save);
		document.getElementById('drawClose').addEventListener('click', close);
		els.name.addEventListener('keydown', event => {
			if (event.key === 'Enter') {
				event.preventDefault();
				els.name.blur();
			}
		});
		appNodes.drawShellBtn.addEventListener('click', open);
		// Esc 只关手绘弹窗，不顺带把设置面板也关了
		window.addEventListener('keydown', event => {
			if (event.key === 'Escape' && !els.root.classList.contains('is-hidden')) {
				close();
				event.stopImmediatePropagation();
			}
		}, true);
	}

	if (window.__fireworksReady) init();
	else window.addEventListener('fireworks-ready', init, { once: true });
})();
