"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import GlowBorder from "./originkit/GlowBorder";
import FlickerText from "./originkit/FlickerText";
import { ArrowDown, ArrowRight, AudioLines, LockKeyhole, MessageCircle, UsersRound } from "lucide-react";
import styles from "./GuestLanding.module.css";

export default function GuestLanding({ signInHref }: { signInHref: string }) {
  // Static first paint also avoids a flash of motion for reduced-motion users.
  const [allowMotion, setAllowMotion] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setAllowMotion(!media.matches);
    update();
    if (media.addEventListener) media.addEventListener("change", update);
    else media.addListener(update);
    return () => {
      if (media.removeEventListener) media.removeEventListener("change", update);
      else media.removeListener(update);
    };
  }, []);
  return (
    <div className={styles.page}>
      <section className={styles.hero} aria-labelledby="connect-title">
        <div className={styles.kicker}><span /> МЕССЕНДЖЕР ДЛЯ ВАШЕГО КРУГА</div>
        <div className={styles.frame}>
          {allowMotion && <div className={styles.glow} aria-hidden="true" data-origin-kit="glow-border"><GlowBorder mode="standard" direction="clockwise" speed={10} hoverMultiplier={5} rainbowColors={[]} glowColor="#00FFE8" tailColor="#00EDFF66" baseColor="#FFFFFF0A" tailLength={60} dualTails borderWidth={2} rounded={10} /></div>}
          <div className={styles.frameInner}>
            <span className={styles.frameLabel}>ПРОСТРАНСТВО ДЛЯ ОБЩЕНИЯ</span>
            <h1 id="connect-title" className={styles.wordmark} aria-label="CONNECT">{allowMotion ? <span aria-hidden="true" data-origin-kit="flicker-text"><FlickerText tag="span" text="CONNECT" font={{ fontFamily: "inherit", fontSize: "inherit", fontWeight: 800, lineHeight: 1, letterSpacing: "inherit" }} /></span> : "CONNECT"}</h1>
            <span className={styles.frameCaption}>Быть на связи — просто.</span>
          </div>
        </div>
        <p className={styles.intro}>Разговоры, сообщества и важные моменты — в одном месте. Оставайтесь рядом, где бы вы ни были.</p>
        <div className={styles.actions}>
          <Link href={signInHref} className={styles.primary}>Войти или зарегистрироваться <ArrowRight size={19} aria-hidden="true" /></Link>
          <a href="#about-connect" className={styles.secondary}>Узнать больше <ArrowDown size={17} aria-hidden="true" /></a>
        </div>
      </section>
      <section className={styles.features} id="about-connect" aria-labelledby="features-title">
        <div className={styles.sectionHeading}>
          <div><span className={styles.eyebrow}>БЛИЖЕ К ВАЖНОМУ</span><h2 id="features-title">Общение, которому<br />есть место в жизни.</h2></div>
          <p>От короткого сообщения близкому человеку до общего пространства для друзей, команды или сообщества.</p>
        </div>
        <div className={styles.cards}>
          <article className={styles.card}><div className={`${styles.icon} ${styles.blue}`}><MessageCircle size={23} aria-hidden="true" /></div><h3>Разговоры без лишнего</h3><p>Личные переписки, файлы и голосовые сообщения — когда важно быстро рассказать о главном.</p></article>
          <article className={styles.card}><div className={`${styles.icon} ${styles.purple}`}><UsersRound size={23} aria-hidden="true" /></div><h3>Свои люди рядом</h3><p>Создавайте сообщества, собирайте участников в каналах и обсуждайте то, что вас объединяет.</p></article>
          <article className={styles.card}><div className={`${styles.icon} ${styles.orange}`}><AudioLines size={23} aria-hidden="true" /></div><h3>Больше, чем текст</h3><p>Голосовые и видеозвонки помогают услышать друг друга, даже когда встретиться не получается.</p></article>
        </div>
      </section>
      <section className={styles.moment} aria-label="Общение и приватность">
        <div className={styles.momentPhoto} role="img" aria-label="Два человека беседуют за столом" />
        <div className={styles.momentText}><span className={styles.eyebrow}>СОЗДАНО ДЛЯ ОБЩЕНИЯ</span><h2>Для разговоров,<br />которые важны.</h2><p>Встречайтесь в сообществах и поддерживайте связь с теми, кто вам дорог. Понятный интерфейс помогает сосредоточиться на людях, а не на настройках.</p><div className={styles.privacy}><LockKeyhole size={20} aria-hidden="true" /><span><strong>Внимание к приватности</strong><br />Доступ к личным диалогам и закрытым каналам ограничен участниками. Защита соединения зависит от настройки HTTPS на сервере.</span></div></div>
      </section>
      <footer className={styles.footer}><strong>TZ CONNECT</strong><span>Для людей. Для общения.</span><Link href={signInHref}>Начать <ArrowRight size={16} aria-hidden="true" /></Link></footer>
    </div>
  );
}
