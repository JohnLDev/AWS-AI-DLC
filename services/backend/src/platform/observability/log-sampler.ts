/**
 * Amostrador de logs (LC-U3-09): no máximo 1 linha por chave a cada janela. Serve às rejeições do webhook, para um
 * ataque não encher o log (o restante só soma na métrica). Guarda no máximo `maxKeys` chaves, para não crescer sem limite.
 */
export class LogSampler {
  private readonly lastLogged = new Map<string, number>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly windowMs = 10_000,
    private readonly maxKeys = 1_000,
  ) {}

  shouldLog(key: string): boolean {
    const now = this.now();
    const last = this.lastLogged.get(key);
    if (last !== undefined && now - last < this.windowMs) return false;
    if (this.lastLogged.size >= this.maxKeys) this.prune(now);
    this.lastLogged.set(key, now);
    return true;
  }

  private prune(now: number): void {
    for (const [key, last] of this.lastLogged) {
      if (now - last >= this.windowMs) this.lastLogged.delete(key);
    }
    if (this.lastLogged.size >= this.maxKeys) this.lastLogged.clear();
  }
}
