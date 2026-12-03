import { motion } from 'framer-motion';

/**
 * Spring-physics staggered text reveal. Each unit (word or character) is masked and springs up from below,
 * overshoots slightly and locks into place. `active` flips the whole line in or out.
 */
const container = (stagger, delay) => ({
  in: { transition: { staggerChildren: stagger, delayChildren: delay } },
  out: { transition: { staggerChildren: 0.012, staggerDirection: -1 } },
});

const unit = {
  out: { y: '120%', rotate: 7, opacity: 0, transition: { type: 'spring', stiffness: 260, damping: 28, mass: 0.7 } },
  in: { y: '0%', rotate: 0, opacity: 1, transition: { type: 'spring', stiffness: 190, damping: 16, mass: 0.85 } },
};

export function KineticLine({ text, active, by = 'word', stagger = 0.055, delay = 0.05, className = '', unitClass = '' }) {
  const units = by === 'char' ? Array.from(text) : text.split(' ');
  return (
    <>
      <span className="sr-only">{text}</span>
      <motion.span aria-hidden variants={container(stagger, delay)} initial="out" animate={active ? 'in' : 'out'} className={`inline-flex flex-wrap ${className}`}>
      {units.map((u, i) => (
        <span key={`${u}-${i}`} className={`inline-block overflow-hidden pb-[0.14em] align-bottom ${by === 'word' ? 'mr-[0.28em]' : ''}`}>
          <motion.span variants={unit} className={`inline-block will-change-transform ${unitClass}`}>
            {u === ' ' ? '\u00A0' : u}
          </motion.span>
        </span>
      ))}
      </motion.span>
    </>
  );
}

/** A tag chip that springs in from the left. */
export function KineticTag({ active, children, color }) {
  return (
    <motion.div
      initial={{ x: -28, opacity: 0 }}
      animate={active ? { x: 0, opacity: 1 } : { x: -28, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 220, damping: 20, mass: 0.8 }}
      className="mb-3 flex items-center gap-3 text-[11px] font-semibold tracking-[0.2em]"
      style={{ color }}
    >
      {children}
    </motion.div>
  );
}
