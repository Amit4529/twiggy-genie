import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";

interface Item {
  name: string;
  price: number;
  quantity: number;
}
interface Choice extends Item {
  requiresReplacement?: boolean;
  portions?: number;
  source: string;
  eta_minutes: number;
  allergens: string[];
  spice_level: number;
  rating: number;
}
interface Cart {
  restaurant: { name: string };
  items: Item[];
  total: number;
  eta_minutes: number;
  address: string;
  revision: number;
}
const reasons = {
  offline: "Local matching",
  local: "Local matching",
  groq: "Groq · GPT-OSS 120B",
  timeout: "Groq timed out · using local matching",
  unavailable: "Groq unavailable · using local matching",
  invalid: "Couldn’t verify the AI reply · using local matching",
  busy: "Genie is busy · using local matching",
  key: "Groq key rejected · using local matching",
  limit: "Groq limit reached · using local matching",
};
interface Message {
  text: string;
  archived?: boolean;
  retired?: boolean;
  status?: boolean;
  user?: boolean;
  engine?: keyof typeof reasons;
  tools?: string[];
  prompts?: string[];
  options?: Choice[];
  kind?: string;
  preview?: Cart;
  revision?: number;
  thinking?: boolean;
}
interface Props {
  messages: Message[];
  busy: boolean;
  total: number;
  revision: number;
  configured: boolean;
  budget: number;
  city: string;
}
function Receipt({ data }: { data: Cart }) {
  return (
    <div className="receipt">
      <h3>{data.restaurant.name}</h3>
      {data.items.map((item, i) => (
        <div className="line" key={i}>
          <span>
            {item.name}
            <small>
              ₹{item.price} × {item.quantity}
            </small>
          </span>
          <b>₹{item.price * item.quantity}</b>
        </div>
      ))}
      <div className="row total">
        <strong>Total</strong>
        <strong>₹{data.total}</strong>
      </div>
      <p>
        <i className="icon-clock-3" aria-hidden="true" /> {data.eta_minutes}{" "}
        minutes · {data.address}
      </p>
    </div>
  );
}
function Actions({ message: m }: { message: Message }) {
  return (
    <>
      {m.options?.map((d, i) => (
        <button key={i} className="choice" data-ask={"add " + (i + 1)}>
          <span>
            {d.portions && `${d.portions} × `}
            {d.name}
            {d.requiresReplacement && <small>Review replacement</small>}
            <small>
              {d.source} · {d.eta_minutes} min · ★ {d.rating}
            </small>
            <small>
              Spice {d.spice_level}/5 ·{" "}
              {d.allergens.join(", ").replaceAll("_", " ") ||
                "No allergens listed"}
            </small>
          </span>
          ₹{d.price * (d.portions ?? 1)}
        </button>
      ))}
      {m.prompts?.map((q) => (
        <button key={q} className="choice" data-ask={q}>
          {q}
        </button>
      ))}
      {m.kind === "switch" && (
        <div className="row">
          <button className="primary" data-ask="replace cart">
            Replace cart
          </button>
          <button className="secondary" data-ask="no">
            Keep cart
          </button>
        </div>
      )}
      {(m.kind === "preview" || m.kind === "extra") && (
        <div className="row">
          <button className="primary" data-ask="yes">
            {m.kind === "extra" ? "Confirm again" : "Yes, confirm"}
          </button>
          <button className="secondary" data-ask="no">
            No
          </button>
        </div>
      )}
    </>
  );
}
function Bubble({
  message: m,
  active,
  revision,
}: {
  message: Message;
  active: boolean;
  revision: number;
}) {
  if (m.user) return <p className="user">{m.text}</p>;
  if (m.status)
    return (
      <p className="event">
        <i className="icon-bike" aria-hidden="true" /> {m.text}
      </p>
    );
  const expectedRevision = m.preview?.revision ?? m.revision;
  const stale = expectedRevision !== undefined && expectedRevision !== revision;
  return (
    <div className="bot">
      {m.archived && <small>Previous reply</small>}
      {m.engine && (
        <small
          className={"genie-source " + (m.engine === "groq" ? "model" : "")}
        >
          {reasons[m.engine]}
        </small>
      )}
      {!!m.tools?.length && (
        <details className="trace">
          <summary>
            <i className="icon-route" aria-hidden="true" /> {m.tools.length}{" "}
            tool call{m.tools.length === 1 ? "" : "s"} ·{" "}
            {m.tools.at(-1)?.replaceAll("_", " ")}
          </summary>
          {m.tools.map((t, i) => (
            <div key={i}>{t}</div>
          ))}
        </details>
      )}
      <p>
        {m.text ||
          (m.thinking
            ? "Understanding your request…"
            : "Checking your options…")}
      </p>
      {m.preview && <Receipt data={m.preview} />}
      {active &&
        !m.archived &&
        (m.retired && m.kind === "switch" ? (
          <button className="choice" data-ask="replace cart">
            Review proposed change
          </button>
        ) : m.retired && m.preview ? (
          <button className="choice" data-ask="review cart">
            Review cart again
          </button>
        ) : stale ? (
          <button className="choice" data-ask="review cart">
            Cart changed · Review again
          </button>
        ) : (
          <Actions message={m} />
        ))}
    </div>
  );
}
function Messages({
  messages,
  busy,
  total,
  revision,
  configured,
  city,
  budget,
}: Props) {
  const latest = messages.findLastIndex((entry) => !entry.status);
  if (!messages.length)
    return (
      <div className="bot">
        <p>
          What sounds good in {city}? I’ll check your ₹{budget} budget, diet and
          listed allergens.
        </p>
        <button
          className="choice"
          data-ask={"Suggest something spicy up to " + Math.min(budget, 300)}
        >
          Something spicy up to ₹{Math.min(budget, 300)}
        </button>
        <button
          className="choice"
          data-ask={
            configured
              ? "I fancy a crisp South Indian crepe. What can I get?"
              : "Show me dosa"
          }
        >
          A crispy dosa
        </button>
        <button className="choice" data-ask="my usual">
          Find my usual
        </button>
        {total > 0 && (
          <button className="choice" data-ask="review cart">
            Review my cart
          </button>
        )}
      </div>
    );
  return (
    <>
      {messages.map((message, i) => (
        <Bubble
          key={i}
          message={message}
          active={i === latest && !busy}
          revision={revision}
        />
      ))}
    </>
  );
}
let root: Root | undefined;
let target: HTMLElement | undefined;
export function unmountMessages() {
  root?.unmount();
  root = undefined;
  target = undefined;
}
export function renderMessages(el: HTMLElement, props: Props) {
  if (!root || el !== target) {
    unmountMessages();
    target = el;
    root = createRoot(el);
  }
  flushSync(() => root?.render(<Messages {...props} />));
}
