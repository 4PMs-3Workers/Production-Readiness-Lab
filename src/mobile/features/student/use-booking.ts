import { useCallback, useEffect, useRef, useState } from 'react';
import { open, businessDay } from './calendar';
import { Failure } from './errors';
import { validText, type Result } from './recovery';
import { useRead, type Host } from './shared';
import type { Purpose, Staff, Slot } from './wire';

export function useBooking({ host, epoch }: { host: Host; epoch: number }) {
  const { api, recovery } = host;
  const [result, setResult] = useState<Result>();
  const [p, setPurpose] = useState<Purpose>();
  const [s, setStaff] = useState<Staff>();
  const [day, setDay] = useState('');
  const [choice, select] = useState<{ key: string; slot: Slot }>();
  const [description, edit] = useState<string | null>(null);
  const [confirm, review] = useState(false);
  const [page, turn] = useState(1);
  const [count, bump] = useState(0);
  const [inspection, recheck] = useState(0);
  const [notice, warn] = useState<unknown>();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const preflight = useRef<AbortController | null>(null);
  useEffect(() => () => preflight.current?.abort(), [epoch]);
  const refresh = () => {
    select(undefined);
    review(false);
    bump((n) => n + 1);
  };
  function reset(next?: Purpose, staff?: Staff, date = '') {
    setPurpose(next);
    setStaff(staff);
    setDay(date);
    turn(1);
    refresh();
  }
  useEffect(() => {
    alive.current = true;
    let valid = true;
    void recovery.run({ kind: 'inspect' }).then(
      (r) => {
        if (valid && api.session.current()) setResult(r);
      },
      () => {
        if (valid) setResult({ phase: 'blocked' });
      },
    );
    return () => {
      valid = false;
      alive.current = false;
    };
  }, [recovery, api, inspection]);
  const ready = result?.phase === 'empty' && !busy;
  const key = JSON.stringify([epoch, count, p?.id, s?.id, day, page, ready]);
  const state = useRead(
    key,
    useCallback(
      async (signal) => {
        if (!ready) return null;
        const r = await api.routing(signal);
        if (!r.is_complete) throw new Failure('STUDENT_ROUTING_PROFILE_REQUIRED');
        if (!p) return { purposes: await api.purposes(page, signal) };
        if (!s) return { people: await api.staff(p.id, page, signal) };
        for (let attempt = 0; attempt < 2; attempt++) {
          const c = await api.context(signal);
          if (!day || !open(c, day)) return { calendar: c };
          try {
            return {
              context: c,
              slots: await api.preview(c, p, s, day, signal),
              stale: attempt > 0,
            };
          } catch (e) {
            if (
              attempt ||
              !(e instanceof Failure) ||
              !['STALE', 'VALIDATION_ERROR'].includes(e.code)
            )
              throw e;
          }
        }
        throw new Failure('STALE');
      },
      [api, ready, p, s, page, day],
    ),
  );
  const data = state?.data;
  const businessContext = data?.context ?? data?.calendar;
  useEffect(() => {
    if (!businessContext) return;
    const timer = setInterval(() => {
      if (
        businessDay(new Date().toISOString(), businessContext.timezone) !==
        businessContext.business_date
      ) {
        clearInterval(timer);
        select(undefined);
        review(false);
        bump((n) => n + 1);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [businessContext]);
  const slot = choice?.key === key && data?.slots?.includes(choice.slot) ? choice.slot : undefined;
  function reloadAfter(error: unknown) {
    if (
      error instanceof Failure &&
      [
        'CATALOG_STALE',
        'STAFF_NOT_ELIGIBLE',
        'STUDENT_ROUTING_PROFILE_REQUIRED',
        'OTHER_INTAKE_REQUIRED',
        'NOT_FOUND',
      ].includes(error.code)
    )
      reset();
    else refresh();
  }
  async function submit(recover = false) {
    if (lock.current || !api.session.current()) return;
    lock.current = true;
    setBusy(true);
    warn(undefined);
    try {
      let outcome: Result;
      if (recover) outcome = await recovery.run({ kind: 'recover' });
      else {
        if (
          !p ||
          !s ||
          !slot ||
          !confirm ||
          !data?.context ||
          !validText(description, p.requires_free_text)
        )
          return;
        preflight.current = new AbortController();
        const signal = preflight.current.signal;
        const c = await api.context(signal);
        if (
          !open(c, day) ||
          c.configuration_revision !== data.context.configuration_revision ||
          c.timezone !== data.context.timezone ||
          c.business_date !== data.context.business_date
        )
          throw new Failure('STALE');
        const slots = await api.preview(c, p, s, day, signal);
        if (
          !slots.some((item) => item.starts_at === slot.starts_at && item.ends_at === slot.ends_at)
        )
          throw new Failure('STALE');
        if (signal.aborted || !alive.current || !api.session.current()) return;
        outcome = await recovery.run({
          kind: 'submit',
          body: { purpose_id: p.id, staff_id: s.id, starts_at: slot.starts_at, description },
        });
      }
      if (!api.session.current()) return;
      if (outcome.phase === 'confirmed') {
        host.changed();
        if (alive.current) {
          setResult(outcome);
          host.navigate({ name: 'detail', id: outcome.receipt.id });
        }
      } else if (outcome.phase === 'rejected' || outcome.phase === 'unsent') {
        warn(outcome.error);
        reloadAfter(outcome.error);
        setResult({ phase: 'empty' });
      } else setResult(outcome);
    } catch (error) {
      warn(error);
      reloadAfter(error);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const retry = () => {
    warn(undefined);
    if (result?.phase === 'blocked' || result?.phase === 'conflict') recheck((n) => n + 1);
    reloadAfter(state?.error);
  };

  return {
    result,
    p,
    s,
    day,
    key,
    state,
    data,
    slot,
    description,
    confirm,
    notice,
    busy,
    reset,
    submit,
    retry,
    turn,
    select,
    review,
    edit,
  };
}
