// Hero demo shown at the top of the README

// %demo height=430 warmup=true

// %% pause=600
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=.noUi-handle drag=.noUi-handle:110,-165,80 pause=1800
val slider = IntSlider(
  value = 5, min = 0, max = 10, description = "n"
)
val label = Label(value = "n² = 25")
slider.value.observe { n =>
  label.value() = s"n² = ${n * n}"
}
VBox(Seq(slider, label))
