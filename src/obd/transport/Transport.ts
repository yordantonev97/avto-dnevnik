/**
 * Текстов канал до ELM327 адаптера. Една и съща логика (ElmClient) работи
 * върху Web Bluetooth (Bluefy), симулатор, а по-късно и върху Capacitor BLE
 * в нативно приложение — сменя се само транспортът.
 */
export interface Transport {
  readonly name: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Нова връзка към същия адаптер, без потребителят да го избира пак. */
  reconnect?(): Promise<void>;
  /** false само когато е сигурно, че връзката я няма. */
  isConnected?(): boolean;
  write(text: string): Promise<void>;
  onData(cb: (chunk: string) => void): void;
  onDisconnect(cb: () => void): void;
}
