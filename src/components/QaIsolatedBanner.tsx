'use client';

export function QaIsolatedBanner() {
  if (process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE !== 'isolated-qa') {
    return null;
  }
  return (
    <div
      className="sticky top-0 z-[9999] w-full bg-violet-700 px-3 py-1 text-center text-[11px] font-black uppercase tracking-widest text-white shadow"
      role="status"
    >
      QA aislado · Supabase 127.0.0.1:54331 · sin datos productivos
    </div>
  );
}