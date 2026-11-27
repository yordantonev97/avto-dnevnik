/**
 * Текстов канал до ELM327 адаптера. Една и съща логика (ElmClient) работи
 * върху Web Bluetooth (Bluefy), симулатор, а по-късно и върху Capacitor BLE
 * в нативно приложение — сменя се само транспортът.
 */
export interface Transport {
  readonly name: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  write(text: string): Promise<void>;
  onData(cb: (chunk: string) => void): void;
  onDisconnect(cb: () => void): void;
}
