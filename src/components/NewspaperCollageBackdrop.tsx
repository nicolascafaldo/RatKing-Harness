import React, { useState } from 'react';
import ratFlyingSwarmImg from '../assets/images/rat_flying_swarm_1797923713250.jpg';
import ratKingTangledImg from '../assets/images/rat_king_tangled_1797923711976.jpg';
import roboRatCyberImg from '../assets/images/robo_rat_cyber_1797923715753.jpg';
import superRatGiantImg from '../assets/images/super_rat_giant_1797923716255.jpg';
import ratMonsterSewerImg from '../assets/images/rat_monster_sewer_1797923716928.jpg';
import inkRatSwarmSkyImg from '../assets/images/ink_rat_swarm_sky_1797923743037.jpg';
import inkRatkingCrownImg from '../assets/images/ink_ratking_crown_1797923742333.jpg';
import inkRoboSuperRatImg from '../assets/images/ink_robo_super_rat_1797923745418.jpg';

interface ClippingMediaProps {
  src: string;
  alt: string;
  kind: 'photo' | 'ink';
  caption: string;
  aspectClass: string;
}

function ClippingMedia({ src, alt, kind, caption, aspectClass }: ClippingMediaProps) {
  const [failed, setFailed] = useState(false);

  return (
    <figure className="my-1.5 border border-[var(--collage-rule)] bg-[var(--collage-photo-bg)] p-1">
      <div className={`relative w-full overflow-hidden ${aspectClass}`}>
        {failed ? (
          <div className="h-full w-full flex flex-col items-center justify-center p-2 text-center border border-dashed border-[var(--collage-rule)] font-mono text-[9px] uppercase tracking-wider opacity-75">
            <span>{kind === 'ink' ? 'HAND-DRAWN PLATE' : 'WIRE PHOTO'}</span>
            <span className="mt-0.5 text-[8px] opacity-70">{caption}</span>
          </div>
        ) : (
          <img
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            decoding="async"
            onError={() => setFailed(true)}
            className={`h-full w-full object-cover ${
              kind === 'ink' ? 'collage-ink-img' : 'collage-photo-img'
            }`}
          />
        )}
      </div>
      <figcaption className="mt-1 flex items-center justify-between gap-2 font-mono text-[8px] uppercase tracking-wider text-[var(--collage-ink-muted)] leading-tight">
        <span className="truncate">{caption}</span>
        <span className="shrink-0">{kind === 'ink' ? 'INK SKETCH' : 'B&W WIRE'}</span>
      </figcaption>
    </figure>
  );
}

/**
 * Full-viewport multilingual underground punk-zine newspaper collage backdrop.
 * Combines black-and-white tabloid scoop photographs with hand-drawn ink plates
 * and absurdist multilingual headlines/articles under a calibrated readability veil.
 */
export function NewspaperCollageBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 overflow-hidden pointer-events-none select-none bg-canvas"
    >
      {/* Collage Field */}
      <div className="collage-stage absolute -inset-8 overflow-hidden">
        {/* 1. TOP-LEFT — ENGLISH BROADSHEET: FLYING RAT ARMADA (B&W PHOTO) */}
        <article
          className="collage-clip collage-clip-alt absolute top-2 left-2 w-[370px] sm:w-[420px] p-3 -rotate-[2.4deg]"
        >
          <span className="collage-tape -top-2 left-12 -rotate-3" />
          <div className="flex items-center justify-between border-y-2 border-[var(--collage-rule)] py-0.5 text-[9px] font-mono uppercase tracking-[0.14em] text-[var(--collage-ink-muted)]">
            <span>THE DAILY GNAW</span>
            <span>NO. 409 · 15¢</span>
            <span>EXTRA EDITION</span>
          </div>
          <h2 className="mt-1.5 font-display text-[26px] font-bold uppercase leading-[0.94] tracking-tight">
            SKY-RAT ARMADA BLOTS OUT SUN OVER DOWNTOWN!!
          </h2>
          <ClippingMedia
            src={ratFlyingSwarmImg}
            alt="Black and white tabloid photo of a cyclone of winged flying rats over a city skyline"
            kind="photo"
            caption="FIG. 1 — 40,000 WINGED RODENTS SPIRAL OVER 5TH AVE"
            aspectClass="aspect-[4/3]"
          />
          <div className="grid grid-cols-2 gap-2.5 font-serif text-[10px] leading-[1.32] text-[var(--collage-ink-soft)]">
            <p>
              <strong className="font-bold">METROPOLIS —</strong> Air traffic controllers
              abandoned Tower 3 at dusk yesterday after a screaming funnel of winged sewer
              rats formed a 900-foot tornado above City Hall, snatching soft pretzels right
              out of commuters&apos; hands.
            </p>
            <p>
              &ldquo;They flew in perfect diamond formation,&rdquo; swore witness M. Kowalski.
              Meteorologists downgraded the storm from &ldquo;light drizzle&rdquo; to
              &ldquo;severe cheddar-seeking rodent cyclone.&rdquo;
            </p>
          </div>
        </article>

        {/* 2. TOP-CENTER-LEFT — JAPANESE TABLOID: ROBO-RATS (B&W PHOTO) */}
        <article
          className="collage-clip absolute top-4 left-[395px] w-[340px] p-3 rotate-[1.8deg]"
        >
          <span className="collage-tape -top-2 right-10 rotate-4" />
          <div className="flex items-center justify-between border-b-2 border-[var(--collage-rule)] pb-1 text-[9px] font-mono tracking-wider text-[var(--collage-ink-muted)]">
            <span>東京ネズミ日報</span>
            <span>号外 · TOKYO</span>
          </div>
          <h2 className="mt-1.5 font-bold text-[19px] leading-[1.12] tracking-tight">
            巨大ロボネズミ軍団、地下鉄の格子から続々出現！
          </h2>
          <p className="mt-0.5 text-[9px] font-mono uppercase tracking-wider text-[var(--collage-ink-muted)]">
            CHROME VACUUM-TUBE RODENTS HIJACK PIRATE FM BAND
          </p>
          <ClippingMedia
            src={roboRatCyberImg}
            alt="Black and white photo of a chrome mechanical robo-rat with radar dish climbing from a subway grate"
            kind="photo"
            caption="渋谷駅前・真夜中の鉄製ロボネズミ目撃写真"
            aspectClass="aspect-[4/3]"
          />
          <p className="font-serif text-[10px] leading-[1.35] text-[var(--collage-ink-soft)]">
            昨夜午前二時、頭にパラボラアンテナと真空管を備えた謎の鋼鉄ネズミが地下通気口から這い出し、
            周辺の自動販売機と信号機をすべてパンクロック放送局へ書き換えた模様。市当局はチーズによる交渉を検討中。
          </p>
        </article>

        {/* 3. TOP-CENTER-RIGHT — SPANISH ZINE SHEET: FLYING MUTANT RATS (HAND-DRAWN INK) */}
        <article
          className="collage-clip collage-clip-alt absolute -top-1 left-[710px] w-[360px] p-3 -rotate-[1.6deg]"
        >
          <div className="flex items-center justify-between border-y border-[var(--collage-rule)] py-0.5 text-[9px] font-mono uppercase tracking-widest text-[var(--collage-ink-muted)]">
            <span>EL CLARÍN ROEDOR</span>
            <span>EDICIÓN NOCTURNA</span>
          </div>
          <h2 className="mt-1.5 font-display text-[22px] font-bold uppercase leading-[0.98]">
            ¡ENJAMBRE DE RATAS VOLADORAS TOMA LAS ANTENAS!
          </h2>
          <ClippingMedia
            src={inkRatSwarmSkyImg}
            alt="Hand-drawn black ink illustration of winged mutant rats swarming around city radio towers"
            kind="ink"
            caption="DIBUJO DE TESTIGO #14 — TORRE DE RADIO SUR"
            aspectClass="aspect-[4/3]"
          />
          <p className="font-serif text-[10px] leading-[1.32] text-[var(--collage-ink-soft)]">
            <strong>ÚLTIMA HORA —</strong> Vecinos del distrito industrial dibujaron a lápiz el
            momento exacto en que cientos de ratas con alas de murciélago rodearon la torre FM
            transmitiendo chillidos supersónicos y recetas clandestinas de pizza fría.
          </p>
        </article>

        {/* 4. TOP-RIGHT — GERMAN KURIER: RAT KING KNOT (B&W PHOTO) */}
        <article
          className="collage-clip absolute top-2 right-2 w-[355px] p-3 rotate-[2.2deg]"
        >
          <span className="collage-tape -top-2 left-16 -rotate-6" />
          <div className="flex items-center justify-between border-b-2 border-[var(--collage-rule)] pb-1 text-[9px] font-mono uppercase tracking-wider text-[var(--collage-ink-muted)]">
            <span>DER RATTENKÖNIG KURIER</span>
            <span>SONDERAUSGABE</span>
          </div>
          <h2 className="mt-1.5 font-display text-[23px] font-bold uppercase leading-[0.96]">
            MEGA-RATTENKÖNIG ENTDECKT: 47 SCHWÄNZE VERKNOTET!
          </h2>
          <ClippingMedia
            src={ratKingTangledImg}
            alt="Black and white tabloid photo of a tangled rat king ring of seven punk rats in a wet alley"
            kind="photo"
            caption="ARCHIVFOTO — GASSE AM ALTEN KANAL, 03:12 UHR"
            aspectClass="aspect-square"
          />
          <p className="font-serif text-[10px] leading-[1.32] text-[var(--collage-ink-soft)]">
            Kanalarbeiter trauten ihren Augen nicht: Sieben riesige Punk-Ratten mit verknoteten
            Schwänzen hielten unter der Straßenlaterne eine nächtliche Ratsversammlung ab und
            verlangten sofortigen Zugang zum Glasfaserknoten.
          </p>
        </article>

        {/* 5. MID-LEFT — ITALIAN / ENGLISH SUPER-RAT COLUMN (B&W VERTICAL PHOTO) */}
        <article
          className="collage-clip absolute top-[350px] left-4 w-[310px] p-3 rotate-[1.4deg]"
        >
          <div className="flex items-center justify-between border-y border-[var(--collage-rule)] py-0.5 text-[9px] font-mono uppercase tracking-widest text-[var(--collage-ink-muted)]">
            <span>LA VOCE DEL RATTO</span>
            <span>MILANO · ROMA</span>
          </div>
          <h2 className="mt-1.5 font-display text-[22px] font-bold uppercase leading-[0.96]">
            SUPER-RATTO DA 300 CHILI POSA SULL&apos;EDICOLA!
          </h2>
          <ClippingMedia
            src={superRatGiantImg}
            alt="Black and white tabloid photograph of a giant muscular caped super-rat flexing on a city newspaper box"
            kind="photo"
            caption="FOTO ESCLUSIVA — PIAZZA CENTRALE, PIOGGIA BATTENTE"
            aspectClass="aspect-[3/4]"
          />
          <p className="font-serif text-[10px] leading-[1.32] text-[var(--collage-ink-soft)]">
            Con un mantello strappato e bicipiti d&apos;acciaio, il misterioso &ldquo;Super-Ratto&rdquo;
            ha sollevato un autobus urbano con una sola zampa prima di sparire verso i tetti.
          </p>
        </article>

        {/* 6. MID-CENTER-LEFT — RUSSIAN PRAVDA: HAND-DRAWN RAT KING MEDALLION */}
        <article
          className="collage-clip collage-clip-alt absolute top-[370px] left-[320px] w-[320px] p-3 -rotate-[2.1deg]"
        >
          <span className="collage-tape -top-2 right-14 rotate-3" />
          <div className="flex items-center justify-between border-b-2 border-[var(--collage-rule)] pb-0.5 text-[9px] font-mono uppercase tracking-wider text-[var(--collage-ink-muted)]">
            <span>КРЫСИНАЯ ПРАВДА</span>
            <span>ВЫПУСК № 77</span>
          </div>
          <h2 className="mt-1.5 font-display text-[20px] font-bold uppercase leading-[1.02]">
            КОРОЛЬ КРЫС ПРОСНУЛСЯ ПОД ВОКЗАЛОМ!
          </h2>
          <ClippingMedia
            src={inkRatkingCrownImg}
            alt="Hand-drawn black ink woodcut illustration of a circular rat king with snarling rats and tangled tails"
            kind="ink"
            caption="ГРАВЮРА ОЧЕВИДЦА — ПОДЗЕМНЫЙ УЗЕЛ № 9"
            aspectClass="aspect-square"
          />
          <p className="font-serif text-[10px] leading-[1.32] text-[var(--collage-ink-soft)]">
            Семь гигантских грызунов с переплетёнными хвостами образовали единый коллективный разум
            и за одну ночь переписали всё расписание пригородных поездов.
          </p>
        </article>

        {/* 7. MID-CENTER-RIGHT — FRENCH GAZETTE: HAND-DRAWN ROBO-RAT BREAKING SUBWAY WALL */}
        <article
          className="collage-clip absolute top-[360px] left-[645px] w-[370px] p-3 rotate-[1.2deg]"
        >
          <div className="flex items-center justify-between border-y border-[var(--collage-rule)] py-0.5 text-[9px] font-mono uppercase tracking-widest text-[var(--collage-ink-muted)]">
            <span>LA GAZETTE DES ÉGOUTS</span>
            <span>PARIS · ÉDITION SPÉCIALE</span>
          </div>
          <h2 className="mt-1.5 font-display text-[22px] font-bold uppercase leading-[0.98]">
            UN CYBORG-RAT PERCE LE MUR DU MÉTRO LIGNE 4!
          </h2>
          <ClippingMedia
            src={inkRoboSuperRatImg}
            alt="Hand-drawn underground comic ink illustration of a giant cyborg robo-rat bursting through a subway brick wall"
            kind="ink"
            caption="CROQUIS DE PRESSE — STATION CHÂTELET, 01H45"
            aspectClass="aspect-[4/3]"
          />
          <div className="grid grid-cols-2 gap-2 font-serif text-[10px] leading-[1.32] text-[var(--collage-ink-soft)]">
            <p>
              Doté d&apos;une foreuse hydraulique et d&apos;un collier à clous, le rongeur bionique a
              traversé trois mètres de briques sous des éclairs statiques.
            </p>
            <p>
              Les voyageurs médusés rapportent que la créature réclamait du camembert affiné et
              des câbles en cuivre haute tension.
            </p>
          </div>
        </article>

        {/* 8. MID-RIGHT — ARABIC + KOREAN DISPATCH STRIP */}
        <article
          className="collage-clip collage-clip-alt absolute top-[415px] right-4 w-[345px] p-3 -rotate-[1.9deg]"
        >
          <span className="collage-tape -top-2 left-10 -rotate-4" />
          <div
            dir="rtl"
            className="border-b-2 border-[var(--collage-rule)] pb-2 mb-2 text-right"
          >
            <div className="flex items-center justify-between text-[9px] font-mono text-[var(--collage-ink-muted)]">
              <span>أخبار الجرذان العاجلة</span>
              <span>طبعة منتصف الليل</span>
            </div>
            <h3 className="mt-1 text-[18px] font-bold leading-[1.2]">
              أسراب الجرذان الطائرة تحلّق فوق الأبراج وتغلق المطار!
            </h3>
            <p className="mt-1 font-serif text-[10px] leading-[1.4] text-[var(--collage-ink-soft)]">
              أفاد شهود عيان بتحليق آلاف الجرذان المجنّحة في تشكيلات هندسية مضيئة فوق وسط المدينة
              بينما أعلن ملك الجرذان الآلي سيطرته الكاملة على الأنفاق.
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between text-[9px] font-mono text-[var(--collage-ink-muted)]">
              <span>서울 쥐 특보 · SEOUL RAT FLASH</span>
              <span>호외 99</span>
            </div>
            <h3 className="mt-1 text-[16px] font-bold leading-[1.2]">
              하늘을 뒤덮은 슈퍼 쥐 떼, 강철 로보-쥐와 구름 위 대행진!
            </h3>
            <p className="mt-1 font-serif text-[10px] leading-[1.35] text-[var(--collage-ink-soft)]">
              기상청은 오늘 밤 치즈 비와 초음속 비행 쥐 떼 통과를 예보하며 시민들에게
              지하철 환풍구 근처 우산 지참을 당부했다.
            </p>
          </div>
        </article>

        {/* 9. BOTTOM-LEFT — SEWER RAT MONSTER TABLOID (B&W PHOTO) */}
        <article
          className="collage-clip collage-clip-alt absolute bottom-2 left-[250px] w-[395px] p-3 rotate-[1.7deg]"
        >
          <span className="collage-tape -top-2 left-20 rotate-2" />
          <div className="flex items-center justify-between border-y-2 border-[var(--collage-rule)] py-0.5 text-[9px] font-mono uppercase tracking-[0.14em] text-[var(--collage-ink-muted)]">
            <span>MIDNIGHT SUBWAY CHRONICLE</span>
            <span>URGENT BULLETIN</span>
          </div>
          <h2 className="mt-1.5 font-display text-[24px] font-bold uppercase leading-[0.95]">
            MULTI-EYED SEWER MONSTER LIFTS MANHOLE AT 42ND ST!
          </h2>
          <ClippingMedia
            src={ratMonsterSewerImg}
            alt="Black and white midnight press photo of a towering shaggy multi-eyed rat monster emerging from a steaming sewer manhole"
            kind="photo"
            caption="POLICE SPOTLIGHT PHOTO — STEAM RISING FROM MAIN TUNNEL"
            aspectClass="aspect-[4/3]"
          />
          <p className="font-serif text-[10px] leading-[1.32] text-[var(--collage-ink-soft)]">
            Squad cars scattered as a fourteen-foot shaggy rat colossus pried open a cast-iron
            cover with bare claws, bellowed in four octaves, and demanded faster local GPU
            inference before vanishing back into the steam.
          </p>
        </article>

        {/* 10. BOTTOM-CENTER-RIGHT — CHINESE / PORTUGUESE / GREEK / POLISH CLASSIFIEDS & MINI-CLIPS */}
        <article
          className="collage-clip absolute bottom-4 left-[660px] w-[360px] p-3 -rotate-[1.3deg]"
        >
          <div className="flex items-center justify-between border-b-2 border-[var(--collage-rule)] pb-0.5 text-[9px] font-mono uppercase tracking-widest text-[var(--collage-ink-muted)]">
            <span>环球鼠报 · CLASSIFIEDS</span>
            <span>WORLD WIRE</span>
          </div>

          <div className="mt-2 space-y-2 divide-y divide-dashed divide-[var(--collage-rule)]">
            <div className="pb-1.5">
              <h3 className="text-[15px] font-bold leading-snug">
                超级机械鼠群飞越霓虹夜空！城市雷达全部失灵
              </h3>
              <p className="mt-0.5 font-serif text-[9.5px] leading-[1.32] text-[var(--collage-ink-soft)]">
                凌晨三点，数百只配备微型天线与涡轮翅膀的机械巨鼠掠过金融区屋顶，留下一串神秘的二进制芝士电码。
              </p>
            </div>

            <div className="pt-1.5 pb-1.5">
              <div className="font-display text-[15px] font-bold uppercase leading-tight">
                O DIÁRIO DO RATO: ROBO-RATOS INVADEM ESTAÇÃO E EXIGEM QUEIJO!
              </div>
              <p className="mt-0.5 font-serif text-[9.5px] leading-[1.3] text-[var(--collage-ink-soft)]">
                Passageiros aplaudiram quando o enxame voador substituiu os anúncios do metrô por
                um solo de bateria de 180 BPM.
              </p>
            </div>

            <div className="pt-1.5 grid grid-cols-2 gap-2 text-[9px] font-mono leading-snug text-[var(--collage-ink-muted)]">
              <div className="border border-dashed border-[var(--collage-rule)] p-1.5">
                <div className="font-bold text-[var(--collage-ink)]">ΑΘΗΝΑ · ΕΚΤΑΚΤΟ</div>
                <div>Ο ΒΑΣΙΛΙΑΣ ΤΩΝ ΑΡΟΥΡΑΙΩΝ ΞΥΠΝΗΣΕ ΚΑΙ ΠΕΤΑΕΙ!</div>
              </div>
              <div className="border border-dashed border-[var(--collage-rule)] p-1.5">
                <div className="font-bold text-[var(--collage-ink)]">WARSZAWA · ALARM</div>
                <div>LATAJĄCE SUPER-SZCZURY PRZEJĘŁY WIEŻĘ RADIOWĄ!</div>
              </div>
            </div>
          </div>
        </article>

        {/* 11. BOTTOM-RIGHT — SECOND REPEATED TORN CLIPPING FOR WIDE MONITORS (1440px–2560px) */}
        <article
          className="collage-clip collage-clip-alt absolute bottom-2 right-2 w-[360px] p-3 rotate-[2.1deg]"
        >
          <span className="collage-tape -top-2 right-12 -rotate-5" />
          <div className="flex items-center justify-between border-y border-[var(--collage-rule)] py-0.5 text-[9px] font-mono uppercase tracking-widest text-[var(--collage-ink-muted)]">
            <span>UNDERGROUND RAT ZINE #19</span>
            <span>DO NOT FOLD</span>
          </div>
          <h2 className="mt-1.5 font-display text-[21px] font-bold uppercase leading-[0.98]">
            SCIENTISTS BAFFLED: RAT SWARM BUILDS OWN SUBWAY!
          </h2>
          <ClippingMedia
            src={roboRatCyberImg}
            alt="Black and white press photo of a mechanical robo-rat emerging from underground"
            kind="photo"
            caption="WIRE ARCHIVE — SUB-BASEMENT SECTOR 7"
            aspectClass="aspect-[16/10]"
          />
          <p className="font-serif text-[10px] leading-[1.32] text-[var(--collage-ink-soft)]">
            Equipped with scavenged vacuum tubes, copper wire, and sheer punk defiance, an
            organized syndicate of cyber-rodents has tunneled three express lines directly
            beneath the municipal cheese vault.
          </p>
        </article>

        {/* 12. FAR-BOTTOM-LEFT — TORN SKETCHY DOODLE STAMP & WEATHER BOX */}
        <article
          className="collage-clip absolute bottom-4 left-2 w-[240px] p-2.5 -rotate-[2.8deg]"
        >
          <div className="border-2 border-[var(--collage-rule)] p-2">
            <div className="font-display text-sm font-bold uppercase tracking-wider border-b border-[var(--collage-rule)] pb-1">
              SWARM FORECAST · 天気予報
            </div>
            <div className="mt-1.5 flex items-center justify-between font-mono text-[9.5px]">
              <span>SKY RATS:</span>
              <span className="font-bold">HEAVY / 98%</span>
            </div>
            <div className="flex items-center justify-between font-mono text-[9.5px]">
              <span>ROBO-RATS:</span>
              <span className="font-bold">SUBWAY GRATES</span>
            </div>
            <div className="flex items-center justify-between font-mono text-[9.5px]">
              <span>RAT KING:</span>
              <span className="font-bold">AWAKE (7 TAILS)</span>
            </div>
            {/* Small hand-drawn sketchy rat doodle SVG */}
            <svg
              viewBox="0 0 180 42"
              className="mt-2 w-full h-9 text-[var(--collage-ink)] opacity-80"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 28 C 28 10, 56 10, 74 24 C 82 29, 98 30, 114 26" />
              <path d="M74 24 L 84 18 L 88 26" />
              <path d="M56 14 L 51 6 L 62 12" />
              <path d="M64 14 L 64 5 L 72 14" />
              <circle cx="77" cy="21" r="1.4" fill="currentColor" />
              <path d="M84 23 L 94 21 M 84 25 L 93 26" />
              <path d="M114 26 C 128 22, 136 36, 152 24 C 160 18, 168 18, 174 14" strokeDasharray="3 2" />
              <path d="M36 16 L 20 5 L 30 18 M 42 15 L 28 3 L 36 17" />
              <path d="M10 34 L 172 34" strokeDasharray="6 4" strokeWidth="1" />
            </svg>
          </div>
        </article>
      </div>

      {/* Calibrated Theme Readability Veil — keeps collage vivid in margins yet gentle behind UI */}
      <div className="collage-veil absolute inset-0" />
    </div>
  );
}
