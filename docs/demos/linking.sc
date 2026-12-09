// Linking widgets in the front-end

// %demo height=250

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=.noUi-handle drag=.noUi-handle:140,-90,60 pause=1600
val slider = IntSlider(value = 25, max = 100)
val text   = IntText(value = 25)
jslink(slider.value, text.value)
VBox(Seq(slider, text))
