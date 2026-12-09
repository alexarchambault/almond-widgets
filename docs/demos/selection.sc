// Selection widgets

// %demo height=365

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=select select=select:three pause=800 select=select:one pause=1600
val dropdown = Dropdown(
  options = Seq(1, 2, 3),
  labels = Seq("one", "two", "three"),
  value = Some(2),
  description = "Number:"
)
val picked = Label(value = s"value = ${dropdown.value()}")
dropdown.value.observe(v => picked.value() = s"value = $v")
VBox(Seq(dropdown, picked))
