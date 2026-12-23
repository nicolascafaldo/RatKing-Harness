/* ==========================================================================
   RATKING — GITHUB PAGES INTERACTIVE CONTROLLER & COLLAGE RENDERER
   Powers the 3 punk-zine themes, multilingual newspaper collage backdrop,
   OS install tabs, clipboard buttons, screenshot lightbox, and GitHub links.
   ========================================================================== */

(function () {
  'use strict';

  var STORAGE_KEY = 'ratking-site-theme';
  var VALID_THEMES = ['anarchy-zine', 'xerox-flyer', 'toxic-pit'];

  var currentScript = document.currentScript;
  var assetsBase = (currentScript && currentScript.getAttribute('data-assets-base')) || 'assets';
  assetsBase = assetsBase.replace(/\/+$/, '');

  /* 1. Theme Persistence & Switching */
  function applyTheme(themeId) {
    var next = VALID_THEMES.indexOf(themeId) !== -1 ? themeId : 'anarchy-zine';
    document.documentElement.setAttribute('data-theme', next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch (_err) {
      // Ignore private-browsing storage errors.
    }

    var buttons = document.querySelectorAll('[data-theme-pick]');
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      var isCurrent = btn.getAttribute('data-theme-pick') === next;
      btn.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
    }
  }

  function initThemes() {
    var saved = 'anarchy-zine';
    try {
      saved = window.localStorage.getItem(STORAGE_KEY) || 'anarchy-zine';
    } catch (_err) {
      saved = 'anarchy-zine';
    }
    applyTheme(saved);

    document.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-theme-pick]') : null;
      if (!btn) return;
      applyTheme(btn.getAttribute('data-theme-pick'));
    });
  }

  /* 2. Multilingual Rat-Tabloid Newspaper Collage Backdrop (Matches Live App) */
  function createMediaFigure(opts) {
    var fig = document.createElement('figure');
    fig.className = 'collage-figure';

    var box = document.createElement('div');
    box.className = 'collage-media-box ' + opts.aspect;

    var img = document.createElement('img');
    img.src = assetsBase + '/collage/' + opts.file;
    img.alt = opts.alt;
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.loading = 'lazy';
    img.className = opts.kind === 'ink' ? 'collage-ink-img' : 'collage-photo-img';
    img.addEventListener('error', function () {
      box.textContent = '';
      var fb = document.createElement('div');
      fb.className = 'collage-fallback';
      var l1 = document.createElement('span');
      l1.textContent = opts.kind === 'ink' ? 'HAND-DRAWN PLATE' : 'WIRE PHOTO';
      var l2 = document.createElement('span');
      l2.textContent = opts.caption;
      fb.appendChild(l1);
      fb.appendChild(l2);
      box.appendChild(fb);
    });
    box.appendChild(img);

    var cap = document.createElement('figcaption');
    cap.className = 'collage-figcaption';
    var left = document.createElement('span');
    left.textContent = opts.caption;
    var right = document.createElement('span');
    right.textContent = opts.kind === 'ink' ? 'INK SKETCH' : 'B&W WIRE';
    cap.appendChild(left);
    cap.appendChild(right);

    fig.appendChild(box);
    fig.appendChild(cap);
    return fig;
  }

  function renderCollageBackdrop() {
    if (document.querySelector('.collage-root')) return;

    var root = document.createElement('div');
    root.className = 'collage-root';
    root.setAttribute('aria-hidden', 'true');

    var stage = document.createElement('div');
    stage.className = 'collage-stage';

    var clips = [
      {
        altBg: true,
        style: 'top: 8px; left: 8px; width: 410px; transform: rotate(-2.4deg);',
        tapeStyle: 'top: -8px; left: 48px; transform: rotate(-3deg);',
        meta: ['THE DAILY GNAW', 'NO. 409 · 15¢', 'EXTRA EDITION'],
        headline: 'SKY-RAT ARMADA BLOTS OUT SUN OVER DOWNTOWN!!',
        headlineSize: '25px',
        media: {
          file: 'rat-flying-swarm.jpg',
          alt: 'Black and white tabloid photo of winged flying rats over a city skyline',
          kind: 'photo',
          caption: 'FIG. 1 — 40,000 WINGED RODENTS SPIRAL OVER 5TH AVE',
          aspect: 'ar-4-3'
        },
        cols: [
          'METROPOLIS — Air traffic controllers abandoned Tower 3 at dusk yesterday after a screaming funnel of winged sewer rats formed a 900-foot tornado above City Hall.',
          '"They flew in perfect diamond formation," swore witness M. Kowalski. Meteorologists upgraded the alert to severe cheddar-seeking rodent cyclone.'
        ]
      },
      {
        altBg: false,
        style: 'top: 16px; left: 405px; width: 340px; transform: rotate(1.8deg);',
        tapeStyle: 'top: -8px; right: 40px; transform: rotate(4deg);',
        meta: ['東京ネズミ日報', '号外 · TOKYO'],
        headline: '巨大ロボネズミ軍団、地下鉄の格子から続々出現！',
        headlineSize: '19px',
        media: {
          file: 'robo-rat-cyber.jpg',
          alt: 'Black and white photo of a chrome mechanical robo-rat climbing from a subway grate',
          kind: 'photo',
          caption: '渋谷駅前・真夜中の鉄製ロボネズミ目撃写真',
          aspect: 'ar-4-3'
        },
        body: '昨夜午前二時、頭にパラボラアンテナと真空管を備えた謎の鋼鉄ネズミが地下通気口から這い出し、周辺の自動販売機をパンクロック放送局へ書き換えた模様。'
      },
      {
        altBg: true,
        style: 'top: -4px; left: 725px; width: 355px; transform: rotate(-1.6deg);',
        meta: ['EL CLARÍN ROEDOR', 'EDICIÓN NOCTURNA'],
        headline: '¡ENJAMBRE DE RATAS VOLADORAS TOMA LAS ANTENAS!',
        headlineSize: '22px',
        media: {
          file: 'ink-rat-swarm-sky.jpg',
          alt: 'Hand-drawn ink illustration of winged mutant rats swarming radio towers',
          kind: 'ink',
          caption: 'DIBUJO DE TESTIGO #14 — TORRE DE RADIO SUR',
          aspect: 'ar-4-3'
        },
        body: 'ÚLTIMA HORA — Vecinos del distrito industrial dibujaron a lápiz el momento exacto en que cientos de ratas con alas rodearon la torre FM transmitiendo chillidos supersónicos.'
      },
      {
        altBg: false,
        style: 'top: 8px; right: 8px; width: 350px; transform: rotate(2.2deg);',
        tapeStyle: 'top: -8px; left: 64px; transform: rotate(-6deg);',
        meta: ['DER RATTENKÖNIG KURIER', 'SONDERAUSGABE'],
        headline: 'MEGA-RATTENKÖNIG ENTDECKT: 47 SCHWÄNZE VERKNOTET!',
        headlineSize: '22px',
        media: {
          file: 'rat-king-tangled.jpg',
          alt: 'Black and white tabloid photo of a tangled rat king ring in an alley',
          kind: 'photo',
          caption: 'ARCHIVFOTO — GASSE AM ALTEN KANAL, 03:12 UHR',
          aspect: 'ar-square'
        },
        body: 'Kanalarbeiter trauten ihren Augen nicht: Sieben riesige Punk-Ratten mit verknoteten Schwänzen hielten unter der Straßenlaterne eine nächtliche Ratsversammlung ab.'
      },
      {
        altBg: false,
        style: 'top: 355px; left: 16px; width: 310px; transform: rotate(1.4deg);',
        meta: ['LA VOCE DEL RATTO', 'MILANO · ROMA'],
        headline: 'SUPER-RATTO DA 300 CHILI POSA SULL\'EDICOLA!',
        headlineSize: '21px',
        media: {
          file: 'super-rat-giant.jpg',
          alt: 'Black and white tabloid photo of a giant caped super-rat flexing on a newspaper box',
          kind: 'photo',
          caption: 'FOTO ESCLUSIVA — PIAZZA CENTRALE',
          aspect: 'ar-3-4'
        },
        body: 'Con un mantello strappato e bicipiti d\'acciaio, il misterioso "Super-Ratto" ha sollevato un autobus urbano prima di sparire verso i tetti.'
      },
      {
        altBg: true,
        style: 'top: 375px; left: 328px; width: 315px; transform: rotate(-2.1deg);',
        tapeStyle: 'top: -8px; right: 56px; transform: rotate(3deg);',
        meta: ['КРЫСИНАЯ ПРАВДА', 'ВЫПУСК № 77'],
        headline: 'КОРОЛЬ КРЫС ПРОСНУЛСЯ ПОД ВОКЗАЛОМ!',
        headlineSize: '20px',
        media: {
          file: 'ink-ratking-crown.jpg',
          alt: 'Hand-drawn black ink woodcut illustration of a circular rat king',
          kind: 'ink',
          caption: 'ГРАВЮРА ОЧЕВИДЦА — ПОДЗЕМНЫЙ УЗЕЛ № 9',
          aspect: 'ar-square'
        },
        body: 'Семь гигантских грызунов с переплетёнными хвостами образовали единый коллективный разум и переписали расписание пригородных поездов.'
      },
      {
        altBg: false,
        style: 'top: 365px; left: 650px; width: 365px; transform: rotate(1.2deg);',
        meta: ['LA GAZETTE DES ÉGOUTS', 'PARIS · SPÉCIALE'],
        headline: 'UN CYBORG-RAT PERCE LE MUR DU MÉTRO LIGNE 4!',
        headlineSize: '21px',
        media: {
          file: 'ink-robo-super-rat.jpg',
          alt: 'Hand-drawn ink comic illustration of a giant cyborg robo-rat bursting through a subway wall',
          kind: 'ink',
          caption: 'CROQUIS DE PRESSE — STATION CHÂTELET, 01H45',
          aspect: 'ar-4-3'
        },
        cols: [
          'Doté d\'une foreuse hydraulique et d\'un collier à clous, le rongeur bionique a traversé trois mètres de briques sous des éclairs statiques.',
          'Les voyageurs médusés rapportent que la créature réclamait du camembert affiné et des câbles en cuivre haute tension.'
        ]
      },
      {
        altBg: true,
        style: 'top: 425px; right: 16px; width: 340px; transform: rotate(-1.9deg);',
        tapeStyle: 'top: -8px; left: 40px; transform: rotate(-4deg);',
        meta: ['أخبار الجرذان العاجلة', '서울 쥐 특보'],
        headline: 'أسراب الجرذان الطائرة تحلّق فوق الأبراج!',
        headlineSize: '18px',
        rtl: true,
        body: 'أفاد شهود عيان بتحليق آلاف الجرذان المجنّحة في تشكيلات هندسية مضيئة فوق وسط المدينة — 하늘을 뒤덮은 슈퍼 쥐 떼, 강철 로보-쥐와 구름 위 대행진!'
      },
      {
        altBg: true,
        style: 'bottom: 10px; left: 255px; width: 390px; transform: rotate(1.7deg);',
        tapeStyle: 'top: -8px; left: 80px; transform: rotate(2deg);',
        meta: ['MIDNIGHT SUBWAY CHRONICLE', 'URGENT BULLETIN'],
        headline: 'MULTI-EYED SEWER MONSTER LIFTS MANHOLE AT 42ND ST!',
        headlineSize: '23px',
        media: {
          file: 'rat-monster-sewer.jpg',
          alt: 'Black and white press photo of a towering multi-eyed rat monster emerging from a sewer',
          kind: 'photo',
          caption: 'POLICE SPOTLIGHT PHOTO — MAIN TUNNEL',
          aspect: 'ar-4-3'
        },
        body: 'Squad cars scattered as a fourteen-foot shaggy rat colossus pried open a cast-iron cover with bare claws and demanded faster local GPU inference.'
      },
      {
        altBg: false,
        style: 'bottom: 16px; right: 14px; width: 360px; transform: rotate(-1.6deg);',
        meta: ['环球鼠报 · WORLD WIRE', 'WARSZAWA · ΑΘΗΝΑ'],
        headline: '超级机械鼠群飞越霓虹夜空！O DIÁRIO DO RATO',
        headlineSize: '18px',
        body: '凌晨三点，数百只配备微型天线与涡轮翅膀的机械巨鼠掠过金融区屋顶。Ο ΒΑΣΙΛΙΑΣ ΤΩΝ ΑΡΟΥΡΑΙΩΝ ΞΥΠΝΗΣΕ! LATAJĄCE SUPER-SZCZURY PRZEJĘŁY WIEŻĘ RADIOWĄ!'
      }
    ];

    for (var i = 0; i < clips.length; i++) {
      var item = clips[i];
      var art = document.createElement('article');
      art.className = 'collage-clip' + (item.altBg ? ' collage-clip-alt' : '');
      art.setAttribute('style', item.style);

      if (item.tapeStyle) {
        var tape = document.createElement('span');
        tape.className = 'collage-tape';
        tape.setAttribute('style', item.tapeStyle);
        art.appendChild(tape);
      }

      var metaBar = document.createElement('div');
      metaBar.className = 'collage-clip-meta';
      for (var m = 0; m < item.meta.length; m++) {
        var sp = document.createElement('span');
        sp.textContent = item.meta[m];
        metaBar.appendChild(sp);
      }
      art.appendChild(metaBar);

      var h2 = document.createElement('h2');
      h2.textContent = item.headline;
      h2.style.fontSize = item.headlineSize;
      if (item.rtl) {
        h2.setAttribute('dir', 'rtl');
        h2.style.textAlign = 'right';
      }
      art.appendChild(h2);

      if (item.media) {
        art.appendChild(createMediaFigure(item.media));
      }

      if (item.cols) {
        var cols = document.createElement('div');
        cols.className = 'collage-clip-cols';
        for (var c = 0; c < item.cols.length; c++) {
          var cp = document.createElement('p');
          cp.textContent = item.cols[c];
          cols.appendChild(cp);
        }
        art.appendChild(cols);
      } else if (item.body) {
        var p = document.createElement('p');
        p.className = 'collage-clip-body';
        p.textContent = item.body;
        if (item.rtl) {
          p.setAttribute('dir', 'rtl');
          p.style.textAlign = 'right';
        }
        art.appendChild(p);
      }

      stage.appendChild(art);
    }

    var veil = document.createElement('div');
    veil.className = 'collage-veil';

    root.appendChild(stage);
    root.appendChild(veil);
    document.body.insertBefore(root, document.body.firstChild);
  }

  /* 3. Interactive OS Install Tabs */
  function initTabs() {
    var groups = document.querySelectorAll('[data-tab-group]');
    for (var g = 0; g < groups.length; g++) {
      (function (group) {
        var buttons = group.querySelectorAll('[data-tab-target]');
        var panels = group.querySelectorAll('[data-tab-panel]');

        function activate(targetId) {
          for (var i = 0; i < buttons.length; i++) {
            var active = buttons[i].getAttribute('data-tab-target') === targetId;
            buttons[i].setAttribute('aria-selected', active ? 'true' : 'false');
          }
          for (var j = 0; j < panels.length; j++) {
            var show = panels[j].getAttribute('data-tab-panel') === targetId;
            panels[j].classList.toggle('is-active', show);
          }
        }

        for (var b = 0; b < buttons.length; b++) {
          buttons[b].addEventListener('click', function () {
            activate(this.getAttribute('data-tab-target'));
          });
        }
      })(groups[g]);
    }
  }

  /* 4. Copy-to-Clipboard Buttons */
  function initCopyButtons() {
    document.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-copy-target]') : null;
      if (!btn) return;
      var sel = btn.getAttribute('data-copy-target');
      var el = document.querySelector(sel);
      if (!el) return;
      var text = el.textContent || '';

      function markCopied() {
        var original = btn.getAttribute('data-copy-label') || btn.textContent;
        btn.setAttribute('data-copy-label', original);
        btn.textContent = 'COPIED!';
        window.setTimeout(function () {
          btn.textContent = original;
        }, 1800);
      }

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text.trim()).then(markCopied).catch(function () {});
      } else {
        var ta = document.createElement('textarea');
        ta.value = text.trim();
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          markCopied();
        } catch (_err) {
          // Ignore clipboard errors in restricted frames.
        }
        document.body.removeChild(ta);
      }
    });
  }

  /* 5. Click-to-Zoom Screenshot Lightbox */
  function initLightbox() {
    var triggers = document.querySelectorAll('[data-lightbox-src]');
    if (!triggers.length) return;

    var modal = document.createElement('div');
    modal.className = 'lightbox';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Application screenshot preview');

    var dialog = document.createElement('div');
    dialog.className = 'lightbox-dialog';

    var bar = document.createElement('div');
    bar.className = 'lightbox-bar';

    var title = document.createElement('div');
    title.className = 'shot-caption-title';

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'kinetic-btn kinetic-btn-sm kinetic-btn-primary';
    closeBtn.textContent = 'CLOSE [ESC]';

    bar.appendChild(title);
    bar.appendChild(closeBtn);

    var wrap = document.createElement('div');
    wrap.className = 'lightbox-img-wrap';

    var img = document.createElement('img');
    img.referrerPolicy = 'no-referrer';
    wrap.appendChild(img);

    dialog.appendChild(bar);
    dialog.appendChild(wrap);
    modal.appendChild(dialog);
    document.body.appendChild(modal);

    function close() {
      modal.classList.remove('is-open');
    }

    function open(src, caption) {
      img.src = src;
      img.alt = caption || 'RatKing screenshot';
      title.textContent = caption || 'RATKING SCREENSHOT';
      modal.classList.add('is-open');
      closeBtn.focus();
    }

    closeBtn.addEventListener('click', close);
    modal.addEventListener('click', function (ev) {
      if (ev.target === modal) close();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && modal.classList.contains('is-open')) {
        close();
      }
    });

    for (var i = 0; i < triggers.length; i++) {
      triggers[i].addEventListener('click', function () {
        open(
          this.getAttribute('data-lightbox-src'),
          this.getAttribute('data-lightbox-title')
        );
      });
    }
  }

  /* 6. Auto-Resolve GitHub Repository Links When Hosted on *.github.io */
  function initGitHubLinks() {
    var host = window.location.hostname || '';
    var match = host.match(/^([^.]+)\.github\.io$/i);
    if (!match) return;

    var owner = match[1];
    var parts = (window.location.pathname || '/').split('/').filter(Boolean);
    var repo = parts[0];
    if (!repo || repo.indexOf('.html') !== -1) return;

    var repoUrl = 'https://github.com/' + owner + '/' + repo;
    var releaseUrl = repoUrl + '/releases/latest';
    var rawBase = 'https://raw.githubusercontent.com/' + owner + '/' + repo + '/main/';

    var repoLinks = document.querySelectorAll('[data-gh-repo]');
    for (var i = 0; i < repoLinks.length; i++) {
      var suffix = repoLinks[i].getAttribute('data-gh-repo') || '';
      repoLinks[i].setAttribute('href', repoUrl + suffix);
    }

    var releaseLinks = document.querySelectorAll('[data-gh-release]');
    for (var j = 0; j < releaseLinks.length; j++) {
      var relFile = releaseLinks[j].getAttribute('data-gh-release') || '';
      releaseLinks[j].setAttribute(
        'href',
        relFile ? releaseUrl + '/download/' + relFile : releaseUrl
      );
    }

    var rawLinks = document.querySelectorAll('[data-gh-raw]');
    for (var k = 0; k < rawLinks.length; k++) {
      var rawPath = rawLinks[k].getAttribute('data-gh-raw') || '';
      if (rawPath) {
        rawLinks[k].setAttribute('href', rawBase + rawPath);
      }
    }
  }

  function boot() {
    renderCollageBackdrop();
    initThemes();
    initTabs();
    initCopyButtons();
    initLightbox();
    initGitHubLinks();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
