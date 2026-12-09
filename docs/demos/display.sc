// Creating and displaying widgets

// %demo height=220

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=.noUi-handle drag=.noUi-handle@0:90 drag=.noUi-handle@1:-70,40 pause=1500
val a = IntSlider(value = 3, max = 10, description = "a")
val b = IntSlider(value = 7, max = 10, description = "b")
VBox(Seq(a, b))
