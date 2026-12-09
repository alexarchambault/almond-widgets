// Custom widgets with anywidget

// %demo height=600

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=button.counter-btn click=button.counter-btn pause=500 click=button.counter-btn pause=500 click=button.counter-btn pause=1600
class Counter extends AnyWidget(
  esm = """
    function render({ model, el }) {
      const b = document.createElement("button");
      b.className = "counter-btn";
      const show = () => {
        b.textContent = `count is ${model.get("count")}`;
      };
      b.onclick = () => {
        model.set("count", model.get("count") + 1);
        model.save_changes();
      };
      model.on("change:count", show);
      show();
      el.appendChild(b);
    }
    export default { render };
  """
) {
  val count = prop("count", 0)
}
new Counter
