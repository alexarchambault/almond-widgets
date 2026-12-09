# almond-widgets

[![CI](https://github.com/almond-sh/almond-widgets/actions/workflows/ci.yml/badge.svg)](https://github.com/almond-sh/almond-widgets/actions/workflows/ci.yml)
[![Maven Central](https://img.shields.io/maven-central/v/sh.almond/widgets_3.svg?label=Maven%20Central)](https://central.sonatype.com/artifact/sh.almond/widgets_3)
[![License](https://img.shields.io/badge/License-BSD%203--Clause-blue.svg)](LICENSE)

Interactive [Jupyter widgets](https://ipywidgets.readthedocs.io) for the [Almond](https://almond.sh) Scala kernel — sliders, buttons, dropdowns, layouts, rich outputs, and custom widgets with live two-way state syncing between the notebook front-end and the kernel.

`almond.widgets` provides Scala counterparts of the [ipywidgets 8](https://ipywidgets.readthedocs.io) widget library for **Scala 3**, **2.13**, and **2.12**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.webp">
  <img src="docs/media/hero.webp" alt="Interactive IntSlider and Label widgets in Almond" width="640">
</picture>

## Contents

- [Getting started](#getting-started)
- [Usage](#usage)
  - [Creating and displaying widgets](#creating-and-displaying-widgets)
  - [Properties and observers](#properties-and-observers)
  - [Buttons](#buttons)
  - [Selection widgets](#selection-widgets)
  - [Containers and layout](#containers-and-layout)
  - [Output widgets](#output-widgets)
  - [Interact](#interact)
  - [Linking widgets](#linking-widgets)
  - [Media and file uploads](#media-and-file-uploads)
- [Custom widgets](#custom-widgets)
  - [anywidget](#anywidget)
  - [Third-party widget libraries](#third-party-widget-libraries)
- [Available widgets](#available-widgets)
- [Good to know](#good-to-know)
- [Development](#development)
- [License](#license)

## Getting started

### Loading the library

Add `sh.almond::widgets:0.1.0` in a notebook cell using Scala CLI directives:

```scala
//> using dep sh.almond::widgets:0.1.0
```

or Ammonite's `import $ivy` syntax:

```scala
import $ivy.`sh.almond::widgets:0.1.0`
```

> [!NOTE]
> `almond-widgets` requires **Almond 0.16.0 or later**. It is versioned independently from Almond, so unlike core Almond modules it cannot be loaded with the `_` version placeholder.

### Front-end setup

Widgets are rendered in the notebook front-end, which needs the Jupyter widgets extension:

| Front-end | Setup |
| --- | --- |
| **JupyterLab** / **Jupyter Notebook 7** | Install `jupyterlab_widgets` (or `ipywidgets`, which includes it) in your Jupyter Python environment: `pip install jupyterlab_widgets` |
| **VS Code** | Works out of the box |

See [`examples/widgets.ipynb`](examples/widgets.ipynb) for an example notebook showing widgets in action.

## Usage

### Creating and displaying widgets

Widgets are constructed through companion object `apply` methods, which accept named parameters for each property just like ipywidgets constructors:

```scala
val text = Text(value = "Hello", placeholder = "Type something", description = "Text:")
```

Like in ipywidgets, a widget is displayed automatically when it is the result of a cell (or its last expression). Widgets assigned to variables are not displayed on their own, so you can compose them into layouts first:

```scala
val a = IntSlider(description = "a")
val b = IntSlider(description = "b")
HBox(Seq(a, b)) // displays a and b side by side
```

Call `display()` on a widget to render it anywhere inside a cell. A widget can be displayed multiple times — all views stay in sync.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/display-dark.webp">
  <img src="docs/media/display.webp" alt="Creating and displaying multiple IntSlider widgets" width="640">
</picture>

### Properties and observers

Each widget property is a `Prop`. Read its current value with `()`, and update it with `() =` (or `:=`):

```scala
val slider = FloatSlider(value = 0.5, max = 1.0)
slider.value()       // current value, updated as users move the slider
slider.value() = 0.8 // updates the slider in the front-end
slider.max() = 2.0
```

Property names are the camelCase versions of their ipywidgets counterparts (for example, `readout_format` becomes `readoutFormat`). Properties that can be `None` in ipywidgets are `Option`s, except for CSS values and tooltips where an empty string represents no value.

Register a callback with `observe` to react whenever a property changes — whether from user interaction in the front-end or from kernel code:

```scala
val sub = slider.value.observe(v => println(s"new value: $v"))
sub.cancel() // stops calling the callback
```

Use `observeChange` to receive both the previous and new values. To send multiple property updates in a single message, wrap them in `holdSync`:

```scala
slider.holdSync {
  slider.max() = 10.0
  slider.value() = 5.0
}
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/properties-dark.webp">
  <img src="docs/media/properties.webp" alt="Two-way property syncing and holdSync on a FloatSlider" width="640">
</picture>

### Buttons

Use `onClick` to handle clicks on a `Button`:

```scala
val button = Button(description = "Click me", buttonStyle = "success", icon = "check")
button.onClick {
  println("clicked")
}
button
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/buttons-dark.webp">
  <img src="docs/media/buttons.webp" alt="Button click callbacks updating a Label" width="640">
</picture>

### Selection widgets

`Dropdown`, `RadioButtons`, `Select`, `ToggleButtons`, `SelectionSlider`, `SelectMultiple`, and `SelectionRangeSlider` accept options of any Scala type. Only their labels are sent to the front-end — defaulting to each option's `toString`, or custom strings passed via `labels`:

```scala
val dropdown = Dropdown(
  options = Seq(1, 2, 3),
  labels = Seq("one", "two", "three"),
  value = Some(2),
  description = "Number:"
)
dropdown.value()               // Some(2): Option[Int]
dropdown.label()               // Some("two"): Option[String]
dropdown.setOptions(Seq(4, 5)) // updates options and selects the first one
```

The shape of `value` matches the kind of selection widget:

- **Single optional selection** (`Dropdown`, `RadioButtons`, `Select`, `ToggleButtons`): `Option[T]`
- **Single required selection** (`SelectionSlider`): `T`
- **Multiple selection** (`SelectMultiple`): `Seq[T]`
- **Range selection** (`SelectionRangeSlider`): `(T, T)`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/selection-dark.webp">
  <img src="docs/media/selection.webp" alt="Dropdown selection widget with custom labels and typed Scala values" width="640">
</picture>

### Containers and layout

Compose widgets with `HBox`, `VBox`, `Box`, `GridBox`, `Tab`, `Accordion`, and `Stack`, and control CSS styling through `Layout`:

```scala
val buttons = (1 to 4).map(i => Button(description = s"Button $i"))
GridBox(
  children = buttons,
  layout = Layout(gridTemplateColumns = "repeat(2, 150px)", gridGap = "4px")
)
```

```scala
Tab(
  children = Seq(IntSlider(), Text()),
  titles = Seq("Slider", "Text")
)
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/containers-dark.webp">
  <img src="docs/media/containers.webp" alt="Tab container switching between Slider and Text widgets" width="640">
</picture>

### Output widgets

`Output` widgets display rich cell-like output areas. Use `capture` to redirect printed output into the widget — especially useful inside callbacks, which run outside cell execution:

```scala
val button = Button(description = "Click me")
val out    = Output()
button.onClick {
  out.capture {
    println("Button clicked")
  }
}
VBox(Seq(button, out))
```

Like `with out:` blocks in Python, `capture` renders non-fatal exceptions inside the widget instead of re-throwing them. Rich outputs (HTML, images, etc.) can be sent to an `Output` widget via its `outputHandler`:

```scala
Html("<b>Bold</b>").display()(out.outputHandler)
```

> [!NOTE]
> `capture` redirects `println`, `Console.out`, and `Console.err` on the current thread only (output written directly to `System.out` or `System.err` is not captured).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/output-dark.webp">
  <img src="docs/media/output.webp" alt="Output widget capturing println and rich HTML from a button callback" width="640">
</picture>

### Interact

`interact` calls a function whenever any of its input widgets (up to 4) changes, rendering both printed output and the returned value (including rich `Display` values) below the controls:

```scala
interact(IntSlider(value = 5, max = 20), Checkbox(description = "double")) { (n, double) =>
  if (double) 2 * n else n
}
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/interact-dark.webp">
  <img src="docs/media/interact.webp" alt="interact helper recomputing output from IntSlider and Checkbox" width="640">
</picture>

### Linking widgets

Link properties either in the front-end or in the kernel:

- **`jslink` / `jsdlink`**: links properties directly in the browser, so updates stay synchronized even while the kernel is busy or disconnected.
- **`link` / `dlink`**: links properties in the kernel (and returns a `Subscription`). `dlink` also accepts a transformation function `T => U`.

```scala
val slider = IntSlider()
val text   = IntText()
jslink(slider.value, text.value)
HBox(Seq(slider, text))
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/linking-dark.webp">
  <img src="docs/media/linking.webp" alt="Front-end jslink keeping IntSlider and IntText synchronized" width="640">
</picture>

### Media and file uploads

`Image`, `Video`, and `Audio` widgets transfer binary payloads to the front-end via binary buffers, and provide `fromFile` and `fromUrl` helpers:

```scala
Image.fromFile("plot.png")
Image.fromUrl("https://example.com/plot.png")
Image(
  value = java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("plot.png")),
  format = "png"
)
```

`FileUpload` exposes files uploaded by the user as `Seq[UploadedFile]`:

```scala
val upload = FileUpload(accept = ".csv", multiple = true)
upload.value.observe { files =>
  for (file <- files)
    println(s"${file.name}: ${file.size} bytes")
}
upload
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/media-dark.webp">
  <img src="docs/media/media.webp" alt="FileUpload widget receiving a CSV file and displaying its size" width="640">
</picture>

## Custom widgets

### anywidget

Build custom front-end widgets with [anywidget](https://anywidget.dev) by extending `AnyWidget` with an ES module (and optional `css`), declaring synchronized state with `prop`:

```scala
class Counter extends AnyWidget(
  esm = """
    function render({ model, el }) {
      const button = document.createElement("button");
      const update = () => { button.textContent = `count is ${model.get("count")}`; };
      button.addEventListener("click", () => {
        model.set("count", model.get("count") + 1);
        model.save_changes();
      });
      model.on("change:count", update);
      update();
      el.appendChild(button);
    }
    export default { render };
  """
) {
  val count = prop("count", 0)
}

val counter = new Counter
counter.count.observe(n => println(s"count: $n"))
counter
```

Install the `anywidget` Python package in your Jupyter environment so its front-end extension is available.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/anywidget-dark.webp">
  <img src="docs/media/anywidget.webp" alt="Custom Counter widget built with AnyWidget" width="640">
</picture>

### Third-party widget libraries

Use widgets from other installed Jupyter widget extensions via `GenericWidget`, or by extending `DOMWidget` and declaring their synchronized properties with `prop`:

```scala
class MyWidget(implicit manager: WidgetManager) extends DOMWidget(manager) {
  def modelName          = "MyModel"
  def modelModule        = "my-widgets"
  def modelModuleVersion = "^1.0.0"
  def viewName           = Some("MyView")
  def viewModule         = "my-widgets"
  def viewModuleVersion  = "^1.0.0"
  val layout             = prop("layout", Layout())
  val count              = prop("count", 0)
}
```

## Available widgets

Widget classes are generated directly from the [ipywidgets model schema](https://github.com/jupyter-widgets/ipywidgets/blob/main/packages/schema/jupyterwidgetmodels.latest.md), whose documentation describes each widget's properties in detail.

| Category | Widgets |
| --- | --- |
| **Numeric** | `IntSlider`, `FloatSlider`, `FloatLogSlider`, `IntRangeSlider`, `FloatRangeSlider`, `IntProgress`, `FloatProgress`, `IntText`, `BoundedIntText`, `FloatText`, `BoundedFloatText`, `Play` |
| **Boolean** | `Checkbox`, `ToggleButton`, `Valid` |
| **Selection** | `Dropdown`, `RadioButtons`, `Select`, `SelectMultiple`, `ToggleButtons`, `SelectionSlider`, `SelectionRangeSlider` |
| **Text & tags** | `Text`, `Textarea`, `Password`, `Combobox`, `Label`, `HTML`, `HTMLMath`, `TagsInput`, `ColorsInput`, `IntsInput`, `FloatsInput` |
| **Date, time & color** | `DatePicker`, `Time`, `Datetime`, `NaiveDatetime`, `ColorPicker` |
| **Buttons & controllers** | `Button`, `Controller` |
| **Containers & layout** | `Box`, `HBox`, `VBox`, `GridBox`, `Tab`, `Accordion`, `Stack`, `Layout` |
| **Media & files** | `Image`, `Video`, `Audio`, `FileUpload` |
| **Output, links & styles** | `Output`, `Link`, `DirectionalLink`, style widgets (`SliderStyle`, `ButtonStyle`, …) |

## Good to know

- **Implicit `WidgetManager` (and library usage)**: Creating a widget requires an implicit `WidgetManager`, which tracks open widgets in the kernel. Notebook cells obtain one automatically from Almond's implicit `CommHandler`. Methods or libraries creating widgets outside notebook cells can accept an implicit `WidgetManager` (or `almond.interpreter.api.CommHandler`), and depend on `sh.almond::widgets:0.1.0`.
- **Concurrency**: Widget callbacks (`observe`, `onClick`, etc.) run on a kernel thread handling incoming front-end messages. Unlike IPython, Almond can invoke callbacks *while a cell is running*. This keeps widgets responsive during long computations, though callbacks should synchronize access to state shared with running cells.
- **Page reload recovery**: After a browser reload, the front-end automatically restores active widgets by requesting their current state from the kernel.

## Development

The project is built with [Mill](https://mill-build.org) using the included `./mill` launcher.

Run the full test suite:

```sh
./mill __.testForked
```

Check code formatting:

```sh
./mill mill.scalalib.scalafmt.ScalafmtModule/checkFormatAll
```

- `widgets[…].test[…]` runs unit tests against a fake comm handler.
- `widgets[…].kernel-test[…]` runs end-to-end widget tests inside a real Almond Scala kernel.

Like Almond, `widgets` is compiled once per binary Scala version using the oldest supported Scala version for that binary series, while tests are compiled and run across multiple full Scala versions (see [`mill-build/src/widgetsbuild/ScalaVersions.scala`](mill-build/src/widgetsbuild/ScalaVersions.scala)). The Almond and ipywidgets versions built against are configured in [`mill-build/src/widgetsbuild/Versions.scala`](mill-build/src/widgetsbuild/Versions.scala).

### Updating README demos

The demo animations in [`docs/media/`](docs/media) are recorded from a real JupyterLab session using the scripts in [`docs/demos/`](docs/demos/README.md):

```sh
docs/demos/record.sh
```

They can also be re-recorded via the [README demos workflow](.github/workflows/demos.yml).

## License

`almond-widgets` is licensed under the [BSD 3-Clause License](LICENSE).
