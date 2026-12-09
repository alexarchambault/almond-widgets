// Containers and layout

// %demo height=340

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=.lm-TabBar-tab click=.lm-TabBar-tab@1 pause=500 type="input[type=text]:Hello, Almond!" pause=700 click=.lm-TabBar-tab@0 pause=500 drag=.noUi-handle:100 pause=1500
Tab(
  children = Seq(
    IntSlider(value = 3, max = 10, description = "Count:"),
    Text(placeholder = "Type here...", description = "Note:")
  ),
  titles = Seq("Slider", "Text")
)
