import { Message } from "../providers/LLMProvider.js";

export class Conversation {
  private messages: Message[] = [];

  constructor(initialMessages: Message[] = []) {
    this.messages = [...initialMessages];
  }

  public add(message: Message): void {
    this.messages.push(message);
  }

  public getAll(): Message[] {
    return [...this.messages];
  }

  public clear(): void {
    this.messages = [];
  }

  public removeLast(): Message | undefined {
    return this.messages.pop();
  }
}
