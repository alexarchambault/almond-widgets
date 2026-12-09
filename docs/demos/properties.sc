// Properties and two-way syncing

// %demo height=395

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=.noUi-handle drag=.noUi-handle:-80,120 pause=800
val slider = FloatSlider(value = 0.5, max = 1.0)
slider

// %% pause=1800
slider.holdSync {
  slider.max() = 10.0
  slider.value() = 5.0
}
slider.value()
