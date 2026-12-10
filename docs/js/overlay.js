/**
 * 顶部叠加层：新年倒计时 / 祝福语 + 可选的漂浮粒子（设置里默认关闭）。
 *
 * 文字先画到离屏画布，内容变了才贴到主画布：辉光、渐变这些效果不用每帧重算，
 * 叠加层也只保留一张全屏 canvas（原来有三张，都带 mix-blend-mode: lighten）。
 */
(function () {
	'use strict';

	var canvas = document.getElementById('overlay-canvas');
	if (!canvas) return;
	var ctx = canvas.getContext('2d');

	// ---------- 尺寸 ----------

	var viewW = 0;
	var viewH = 0;
	var dpr = 1;
	var safeTop = 0;

	// 刘海屏：读出顶部安全区留白，文字别顶到刘海下面
	function readSafeTop() {
		var probe = document.createElement('div');
		probe.style.cssText = 'position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;height:env(safe-area-inset-top, 0px)';
		document.body.appendChild(probe);
		var height = probe.getBoundingClientRect().height || 0;
		document.body.removeChild(probe);
		return height;
	}

	function resize() {
		var oldW = viewW;
		var oldH = viewH;
		viewW = window.innerWidth;
		viewH = window.innerHeight;
		// 高分屏按 2 倍渲染就够清晰，再高只会多耗性能
		dpr = Math.min(window.devicePixelRatio || 1, 2);
		canvas.width = Math.round(viewW * dpr);
		canvas.height = Math.round(viewH * dpr);
		canvas.style.width = viewW + 'px';
		canvas.style.height = viewH + 'px';
		safeTop = readSafeTop();

		if (particlesEnabled && viewW > 0 && viewH > 0) {
			if (!particles.length || !oldW || !oldH) {
				createParticles();
			}
			else {
				// 视口变了（转屏、地址栏伸缩）：按比例把粒子挪进新的可视范围
				particles.forEach(function (particle) {
					particle.x = particle.x / oldW * viewW;
					particle.y = particle.y / oldH * viewH;
				});
			}
		}

		renderText();
	}

	// ---------- 时间 ----------

	// 北京时间 = UTC+8，没有夏令时
	var BEIJING_OFFSET = 8 * 60 * 60 * 1000;
	var DAY = 24 * 60 * 60 * 1000;

	// 服务器时间与本机时间的差值；同步失败时一直是 0，也就是直接用本机时间
	var clockOffset = 0;

	function now() {
		return Date.now() + clockOffset;
	}

	// 用同源请求的 Date 响应头校准时间，不依赖任何第三方接口
	function syncClock() {
		if (!/^https?:$/.test(window.location.protocol)) return;
		var sentAt = Date.now();
		fetch(window.location.href, { method: 'HEAD', cache: 'no-store' })
			.then(function (response) {
				var header = response.headers.get('Date');
				var serverTime = header ? Date.parse(header) : NaN;
				if (isNaN(serverTime)) return;
				// 补上半个往返延迟，抵消网络耗时
				var offset = serverTime + (Date.now() - sentAt) / 2 - Date.now();
				// 差值不到一秒就认为本机时间没问题
				if (Math.abs(offset) > 1000) {
					clockOffset = offset;
					renderText();
				}
			})
			.catch(function () {
				// 离线或本地直接打开：继续用本机时间
			});
	}

	// 预览开关：
	//   ?newyear=1       假装此刻就是元旦，直接看祝福语
	//   ?newyear=moment  先倒数 3 秒再切到祝福语，模拟跨年那一刻
	var PREVIEW = /[?&]newyear=(\w+)/.exec(window.location.search);
	var PREVIEW_NEW_YEAR = !!PREVIEW && PREVIEW[1] === '1';
	var PREVIEW_MOMENT = !!PREVIEW && PREVIEW[1] === 'moment';
	var previewStart = Date.now();

	// 元旦假期：1 月 1 日～3 日都算"到了新年"
	var NEW_YEAR_DAYS = 3;

	function getPhase(time) {
		var phase = getRealPhase(time);
		if (PREVIEW_MOMENT) {
			var left = 3000 - (Date.now() - previewStart);
			if (left > 0) {
				return { counting: true, year: phase.counting ? phase.year : phase.year + 1, target: time + left };
			}
		}
		if ((PREVIEW_NEW_YEAR || PREVIEW_MOMENT) && phase.counting) {
			return { counting: false, year: phase.year, target: phase.target };
		}
		return phase;
	}

	/**
	 * 倒计时目标：下一个元旦（北京时间 1 月 1 日 00:00）。
	 * 1 月 1 日～3 日显示祝福语，4 日起自动倒数下一年，不用每年改代码。
	 */
	function getRealPhase(time) {
		var year = new Date(time + BEIJING_OFFSET).getUTCFullYear();
		var thisNewYear = Date.UTC(year, 0, 1) - BEIJING_OFFSET;
		if (time < thisNewYear) {
			return { counting: true, year: year, target: thisNewYear };
		}
		if (time < thisNewYear + DAY * NEW_YEAR_DAYS) {
			return { counting: false, year: year, target: thisNewYear };
		}
		return { counting: true, year: year + 1, target: Date.UTC(year + 1, 0, 1) - BEIJING_OFFSET };
	}

	// ---------- 文字 ----------

	var FONT_STACK = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Helvetica Neue",Arial,sans-serif';
	var LABELS = ['天', '时', '分', '秒'];
	// 文字区域从顶部按钮下方开始
	var TEXT_OFFSET = 64;

	var textCanvas = document.createElement('canvas');
	var textCtx = textCanvas.getContext('2d');
	var textTop = 0;
	var textHeight = 0;

	function clamp(value, min, max) {
		return Math.min(max, Math.max(min, value));
	}

	function pad2(value) {
		return (value < 10 ? '0' : '') + value;
	}

	function splitRemaining(ms) {
		var total = Math.max(0, Math.floor(ms / 1000));
		return [
			String(Math.floor(total / 86400)),
			pad2(Math.floor(total % 86400 / 3600)),
			pad2(Math.floor(total % 3600 / 60)),
			pad2(total % 60)
		];
	}

	// 数字用等宽格子排，数值变化时整体不会左右抖动
	function digitCellWidth(size) {
		textCtx.font = 'bold ' + size + 'px ' + FONT_STACK;
		var cell = 0;
		for (var d = 0; d < 10; d++) {
			cell = Math.max(cell, textCtx.measureText(String(d)).width);
		}
		return cell;
	}

	function drawDigits(ctx, value, x, y, cell) {
		for (var i = 0; i < value.length; i++) {
			ctx.fillText(value.charAt(i), x + cell * (i + 0.5), y);
		}
	}

	// 倒计时：上面一行小标题，下面一行发光的大数字，单位跟在数字后面
	function layoutCountdown(phase, remaining) {
		var values = splitRemaining(remaining);
		var maxWidth = viewW - 32;
		var size = clamp(viewW * 0.075, 28, 52);

		function measure(atSize) {
			var unitSize = clamp(atSize * 0.36, 12, 22);
			var cell = digitCellWidth(atSize);
			textCtx.font = 'bold ' + unitSize + 'px ' + FONT_STACK;
			var unitWidth = 0;
			LABELS.forEach(function (label) {
				unitWidth = Math.max(unitWidth, textCtx.measureText(label).width);
			});
			var unitGap = atSize * 0.1;
			var segmentGap = atSize * 0.38;
			var total = 0;
			values.forEach(function (value, i) {
				total += cell * value.length + unitGap + unitWidth + (i < 3 ? segmentGap : 0);
			});
			return { unitSize: unitSize, cell: cell, unitWidth: unitWidth, unitGap: unitGap, segmentGap: segmentGap, total: total };
		}

		var m = measure(size);
		if (m.total > maxWidth) {
			size = Math.floor(size * maxWidth / m.total);
			m = measure(size);
		}

		var captionSize = clamp(size * 0.34, 14, 20);
		// 画布顶部留点余量：中文字形比行框略高，贴着画布上沿会被裁掉一点
		var topPad = captionSize * 0.4;
		var captionGap = captionSize * 1.1;

		return {
			height: topPad + captionSize + captionGap + size * 1.9,
			draw: function (ctx) {
				ctx.textAlign = 'center';
				ctx.textBaseline = 'middle';

				ctx.font = 'bold ' + captionSize + 'px ' + FONT_STACK;
				ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
				ctx.fillText('距离和你一起跨年还有', viewW / 2, topPad + captionSize / 2);

				var cy = topPad + captionSize + captionGap + size * 0.65;

				// 两遍：先带辉光铺底，再画亮色字芯
				for (var pass = 0; pass < 2; pass++) {
					var cursor = (viewW - m.total) / 2;
					for (var i = 0; i < 4; i++) {
						var value = values[i];
						ctx.font = 'bold ' + size + 'px ' + FONT_STACK;
						if (pass === 0) {
							ctx.shadowColor = 'rgba(255, 140, 40, 0.95)';
							ctx.shadowBlur = size * 0.45;
							ctx.fillStyle = '#ffb347';
						}
						else {
							ctx.shadowBlur = 0;
							ctx.shadowColor = 'transparent';
							ctx.fillStyle = '#fff6e5';
						}
						drawDigits(ctx, value, cursor, cy, m.cell);
						cursor += m.cell * value.length + m.unitGap;

						ctx.font = 'bold ' + m.unitSize + 'px ' + FONT_STACK;
						ctx.fillText(LABELS[i], cursor + m.unitWidth / 2, cy + size * 0.16);
						cursor += m.unitWidth + m.segmentGap;
					}
				}
				ctx.shadowBlur = 0;
				ctx.shadowColor = 'transparent';
			}
		};
	}

	// 元旦假期：金色渐变的祝福语
	function layoutGreeting(phase) {
		var content = phase.year + ' 新元伊始 诸事顺利❤️';
		var maxWidth = viewW - 32;
		var size = clamp(viewW * 0.045, 20, 40);
		textCtx.font = 'bold ' + size + 'px ' + FONT_STACK;
		var width = textCtx.measureText(content).width;
		if (width > maxWidth) {
			size = Math.floor(size * maxWidth / width);
		}

		return {
			height: size * 2.4,
			draw: function (ctx) {
				ctx.textAlign = 'center';
				ctx.textBaseline = 'middle';
				ctx.font = 'bold ' + size + 'px ' + FONT_STACK;
				var w = ctx.measureText(content).width;
				var gradient = ctx.createLinearGradient(viewW / 2 - w / 2, 0, viewW / 2 + w / 2, 0);
				gradient.addColorStop(0, '#ffe7a3');
				gradient.addColorStop(0.5, '#ffc247');
				gradient.addColorStop(1, '#ff8a5b');
				ctx.shadowColor = 'rgba(255, 160, 50, 0.75)';
				ctx.shadowBlur = size * 0.45;
				ctx.fillStyle = gradient;
				ctx.fillText(content, viewW / 2, size * 1.1);
				ctx.shadowBlur = 0;
				ctx.shadowColor = 'transparent';
			}
		};
	}

	// 倒计时不能被欢迎弹窗盖住：弹窗上方放不下时整体等比缩小
	var DIALOG_ESTIMATE = 200;

	function availableHeight() {
		var top = (viewH - DIALOG_ESTIMATE) / 2;
		var dialog = document.querySelector('.hello__card');
		if (dialog) {
			var rect = dialog.getBoundingClientRect();
			if (rect.height > 0) top = rect.top;
		}
		return Math.max(48, top - 12 - textTop);
	}

	function renderText() {
		if (!viewW) return;
		var time = now();
		var phase = getPhase(time);
		var layout = phase.counting
			? layoutCountdown(phase, phase.target - time)
			: layoutGreeting(phase);

		textTop = safeTop + TEXT_OFFSET;
		var scale = clamp(availableHeight() / layout.height, 0.45, 1);
		textHeight = Math.min(layout.height * scale, Math.max(0, viewH - textTop));
		textCanvas.width = Math.round(viewW * dpr);
		textCanvas.height = Math.max(1, Math.ceil(textHeight * dpr));
		// 以顶部中线为基准等比缩放
		textCtx.setTransform(dpr * scale, 0, 0, dpr * scale, viewW * dpr * (1 - scale) / 2, 0);
		layout.draw(textCtx);
		needsDraw = true;
	}

	// ---------- 流星 ----------

	// 偶尔划过一颗，落在天空两侧，避开倒计时和弹窗
	var meteor = null;
	var nextMeteorAt = 0;
	var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
	// 预览开关：网址加 ?meteor=1 时每 3 秒划一颗
	var METEOR_PREVIEW = /[?&]meteor=1\b/.test(window.location.search);

	function maybeStartMeteor(timestamp) {
		if (reduceMotion) return;
		if (!nextMeteorAt) {
			nextMeteorAt = timestamp + (METEOR_PREVIEW ? 1500 : 9000 + Math.random() * 14000);
			return;
		}
		if (meteor || timestamp < nextMeteorAt) return;

		var onLeft = Math.random() < 0.5;
		meteor = {
			start: timestamp,
			duration: 900 + Math.random() * 400,
			x: viewW * (onLeft ? 0.06 + Math.random() * 0.22 : 0.72 + Math.random() * 0.22),
			y: viewH * (0.2 + Math.random() * 0.18),
			dir: onLeft ? 1 : -1,
			length: Math.max(70, viewW * 0.12)
		};
		nextMeteorAt = timestamp + (METEOR_PREVIEW ? 3000 : 16000 + Math.random() * 24000);
	}

	function drawMeteor(timestamp) {
		if (!meteor) return;
		var t = (timestamp - meteor.start) / meteor.duration;
		if (t < 0 || t >= 1) {
			meteor = null;
			return;
		}

		var slope = 0.45;
		var travel = Math.max(160, viewW * 0.22);
		var headX = meteor.x + meteor.dir * travel * t;
		var headY = meteor.y + travel * slope * t;
		var length = meteor.length * Math.min(1, t * 3);
		var alpha = Math.sin(t * Math.PI);

		var gradient = ctx.createLinearGradient(headX, headY, headX - meteor.dir * length, headY - slope * length);
		gradient.addColorStop(0, 'rgba(255, 246, 229, ' + (0.9 * alpha).toFixed(3) + ')');
		gradient.addColorStop(1, 'rgba(255, 246, 229, 0)');

		ctx.strokeStyle = gradient;
		ctx.lineWidth = 1.5;
		ctx.lineCap = 'round';
		ctx.beginPath();
		ctx.moveTo(headX, headY);
		ctx.lineTo(headX - meteor.dir * length, headY - slope * length);
		ctx.stroke();
	}

	// ---------- 元旦弹幕 ----------

	var BARRAGE_ROUNDS = 100;
	var BARRAGE_INTERVAL = 3000;
	var barrageTimer = null;

	// 祝福语出现后，每 3 秒来一轮小弹幕，一共 100 轮
	function startBarrage() {
		if (barrageTimer || typeof seqSmallBarrage !== 'function') return;
		var roundsLeft = BARRAGE_ROUNDS;
		barrageTimer = setInterval(function () {
			if (roundsLeft-- <= 0) {
				clearInterval(barrageTimer);
				barrageTimer = null;
				return;
			}
			try {
				seqSmallBarrage();
			} catch (error) {
				// 引擎还没准备好就跳过这一轮
			}
		}, BARRAGE_INTERVAL);
	}

	// ---------- 漂浮粒子（设置里默认关闭） ----------

	var PARTICLE_COUNT = 12;
	var particles = [];
	var particlesEnabled = false;

	function randomBrightColor() {
		return 'hsl(' + Math.floor(Math.random() * 360) + ', 95%, 65%)';
	}

	function createParticles() {
		particles = [];
		for (var i = 0; i < PARTICLE_COUNT; i++) {
			particles.push({
				x: Math.random() * viewW,
				y: Math.random() * viewH,
				vx: Math.random() * 2 - 1,
				vy: Math.random() * 2 - 1,
				radius: 1 + Math.random() * 3.5,
				color: randomBrightColor()
			});
		}
	}

	function drawParticles(step) {
		for (var i = 0; i < particles.length; i++) {
			var particle = particles[i];
			particle.x += particle.vx * step;
			particle.y += particle.vy * step;

			// 碰到边缘就反弹，并拉回屏幕内。
			// 只翻转速度的话，屏幕外的粒子会原地来回抖，永远回不来。
			var r = particle.radius;
			if (particle.x < r) {
				particle.x = r;
				particle.vx = Math.abs(particle.vx);
			}
			else if (particle.x > viewW - r) {
				particle.x = viewW - r;
				particle.vx = -Math.abs(particle.vx);
			}
			if (particle.y < r) {
				particle.y = r;
				particle.vy = Math.abs(particle.vy);
			}
			else if (particle.y > viewH - r) {
				particle.y = viewH - r;
				particle.vy = -Math.abs(particle.vy);
			}

			ctx.fillStyle = particle.color;
			ctx.beginPath();
			ctx.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
			ctx.fill();
		}
	}

	// 跟随设置里的"漂浮粒子"开关
	if (typeof store !== 'undefined') {
		particlesEnabled = !!store.state.config.particles;
		store.subscribe(function (state) {
			var enabled = !!state.config.particles;
			if (enabled && !particlesEnabled && viewW > 0 && viewH > 0) {
				createParticles();
			}
			particlesEnabled = enabled;
			needsDraw = true;
		});
	}

	// ---------- 绘制 ----------

	var lastSecond = -1;
	var wasCounting = true;
	var celebrateStart = 0;
	var needsDraw = true;
	// 粒子很慢，30 帧足够
	var FRAME_INTERVAL = 1000 / 30;
	var lastFrameAt = 0;

	function draw(timestamp) {
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, viewW + 1, viewH + 1);

		if (particlesEnabled) {
			var elapsed = timestamp - lastFrameAt;
			lastFrameAt = timestamp;
			// 粒子速度以 60 帧为基准，换算成当前帧间隔对应的步长
			drawParticles(Math.min(elapsed, 100) / (1000 / 60));
		}

		if (textHeight > 0) {
			var pulse = 1;
			if (celebrateStart) {
				var t = (timestamp - celebrateStart) / 1000;
				if (t > 2.4 || t < 0) {
					celebrateStart = 0;
				}
				else {
					// 跨年那一刻：祝福语放大跳动几下，逐渐平息
					pulse = 1 + 0.1 * Math.sin(t * Math.PI * 4) * (1 - t / 2.4);
				}
			}
			if (pulse === 1) {
				ctx.drawImage(textCanvas, 0, textTop, viewW, textHeight);
			}
			else {
				var cx = viewW / 2;
				var cy = textTop + textHeight / 2;
				ctx.save();
				ctx.translate(cx, cy);
				ctx.scale(pulse, pulse);
				ctx.translate(-cx, -cy);
				ctx.drawImage(textCanvas, 0, textTop, viewW, textHeight);
				ctx.restore();
			}
		}
		drawMeteor(timestamp);
		needsDraw = false;
	}

	function frame(timestamp) {
		window.requestAnimationFrame(frame);
		if (document.hidden) return;
		maybeStartMeteor(timestamp);
		// 文字每秒才变一次，没有动画时不用重画
		if (!needsDraw && !celebrateStart && !meteor) {
			if (!particlesEnabled || timestamp - lastFrameAt < FRAME_INTERVAL - 1) return;
		}
		draw(timestamp);
	}

	function tick() {
		var time = now();
		var second = Math.floor(time / 1000);
		if (second === lastSecond) return;
		lastSecond = second;

		var phase = getPhase(time);
		if (wasCounting && phase.counting && typeof onCountdownTick === 'function') {
			// 倒数最后 10 秒：每秒让引擎放一发
			var secondsLeft = Math.ceil((phase.target - time) / 1000);
			if (secondsLeft <= 10 && secondsLeft > 0) onCountdownTick(secondsLeft);
		}
		if (wasCounting && !phase.counting) {
			// 跨年那一刻
			startBarrage();
			celebrateStart = performance.now();
			if (typeof startNewYearShow === 'function') startNewYearShow();
		}
		wasCounting = phase.counting;

		renderText();
	}

	// ---------- 启动 ----------

	resize();

	// 元旦期间打开页面：直接放小弹幕和庆祝动画（零点齐射只留给跨年那一刻）
	if (!getPhase(now()).counting) {
		wasCounting = false;
		startBarrage();
		celebrateStart = performance.now();
	}

	// 弹窗出现或消失时重新排版
	if (typeof MutationObserver === 'function') {
		new MutationObserver(renderText).observe(document.body, { childList: true });
	}

	window.addEventListener('resize', resize);
	document.addEventListener('visibilitychange', function () {
		if (document.hidden) return;
		lastSecond = -1; // 回到前台立刻刷新一次
		syncClock();
	});

	syncClock();
	setInterval(tick, 250);
	window.requestAnimationFrame(frame);
})();
