import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';

interface Prefill {
  /** Guarda o CPF só em memória, para a tela de login (R-APP-02). */
  setCpf(cpf: string): void;
  /** Devolve o CPF guardado e o apaga: o uso é único. */
  takeCpf(): string | null;
}

const PrefillContext = createContext<Prefill | null>(null);

/** Repassa o CPF já digitado no cadastro ao login, sem gravá-lo no aparelho (Q10 A). */
export function SignInPrefillProvider({ children }: { children: ReactNode }) {
  const cpf = useRef<string | null>(null);
  const value = useMemo<Prefill>(
    () => ({
      setCpf: (next) => {
        cpf.current = next;
      },
      takeCpf: () => {
        const current = cpf.current;
        cpf.current = null;
        return current;
      },
    }),
    [],
  );
  return <PrefillContext.Provider value={value}>{children}</PrefillContext.Provider>;
}

export function useSignInPrefill(): Prefill {
  const value = useContext(PrefillContext);
  if (!value) throw new Error('useSignInPrefill must be used inside SignInPrefillProvider');
  return value;
}
