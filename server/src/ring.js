/** Fixed-size append-only buffer with monotonically increasing ids (for cursor-based polling). */
export class Ring {
  constructor(capacity = 400) {
    this.capacity = capacity;
    this.items = [];
    this.nextId = 1;
  }

  push(item) {
    const entry = { id: this.nextId++, ...item };
    this.items.push(entry);
    if (this.items.length > this.capacity) this.items.splice(0, this.items.length - this.capacity);
    return entry;
  }

  since(id = 0, limit = 120) {
    const out = this.items.filter((e) => e.id > id);
    return out.length > limit ? out.slice(out.length - limit) : out;
  }

  last(n = 50) {
    return this.items.slice(-n);
  }

  get lastId() {
    return this.nextId - 1;
  }
}
