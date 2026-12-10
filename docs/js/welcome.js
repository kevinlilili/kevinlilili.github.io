/**
 * 欢迎弹窗。
 *
 * 浏览器不允许页面在没有任何用户手势时出声，所以：
 *   1. 加载后先直接尝试播放，浏览器允许时就会自动响；
 *   2. 不允许时，点页面任意位置都会开始：关闭弹窗、解锁音乐、放一轮烟花。
 */
var showStarted = false;

function startShow() {
	if (showStarted) return;
	showStarted = true;

	unlockAudio();

	if (typeof seqSmallBarrage === 'function') {
		seqSmallBarrage();
	}
}

function showHello() {
	// 用户已经点过了就不再弹
	if (showStarted) return;

	var hello = document.getElementById('hello');
	if (!hello) return;
	hello.classList.remove('is-hidden');

	var btn = document.getElementById('helloBtn');
	if (btn) {
		btn.addEventListener('click', function () {
			closeHello();
			startShow();
		});
	}
}

function closeHello() {
	var hello = document.getElementById('hello');
	if (hello) hello.classList.add('is-hidden');
}

function unlockAudio() {
	// 用户已经关掉声音时，不要再打开
	if (typeof store !== 'undefined' && !store.state.soundEnabled) return;

	// iOS 和手机 Chrome 要求在用户手势里 resume，否则一直静音
	[typeof soundManager !== 'undefined' ? soundManager : null, typeof bgmSoundManager !== 'undefined' ? bgmSoundManager : null]
		.forEach(function (manager) {
			if (!manager) return;
			try {
				manager.resumeAll();
				// 原有逻辑是延迟 250ms 再 resume，这里同步再试一次，兼容手势校验更严格的浏览器
				if (manager.ctx && manager.ctx.state !== 'running') {
					var resumed = manager.ctx.resume();
					if (resumed && typeof resumed.catch === 'function') {
						resumed.catch(function () {});
					}
				}
			} catch (error) {
				// 音频还没加载好：等下一次点击再解锁
			}
		});
}

// 第一次点 / 按 / 触摸页面任意位置时开始
(function watchForFirstGesture() {
	// touchend 和 pointerup 才算触摸手势，touchstart 不算
	var events = ['touchend', 'pointerup', 'mousedown', 'keydown', 'click'];

	function onGesture(event) {
		// 引擎脚本还没加载完：先不处理，等下一次点击
		if (typeof soundManager === 'undefined' || typeof bgmSoundManager === 'undefined') return;

		// 键盘只认回车和空格
		if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;

		events.forEach(function (type) {
			window.removeEventListener(type, onGesture, true);
		});

		closeHello();
		startShow();
	}

	events.forEach(function (type) {
		window.addEventListener(type, onGesture, { capture: true, passive: true });
	});
})();
